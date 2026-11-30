import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { FastifyPluginAsync } from 'fastify';
import type { MediaKind } from '@anthem/shared';
import { isInFolder, normalizeFolderPath, renameFolderPath } from '@anthem/shared';
import { config } from '../config.js';
import { db, transaction } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { toMedia } from '../mappers.js';
import { enqueueTranscode, generateImageThumbnail, mediaPath, mediaStream, removeMediaFiles, thumbPath } from '../media.js';
import { emitWebhook } from '../webhooks.js';

function kindForMime(mime: string): MediaKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'other';
}

function safeExtension(filename: string, mime: string): string {
  const byMime: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/avif': '.avif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
    'audio/mpeg': '.mp3',
    'audio/mp4': '.m4a',
    'audio/wav': '.wav',
    'audio/ogg': '.ogg',
  };
  if (byMime[mime]) return byMime[mime];
  const ext = extname(filename).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/.test(ext)) return ext;
  return mime.startsWith('image/') ? '.img' : mime.startsWith('video/') ? '.video' : mime.startsWith('audio/') ? '.audio' : '.bin';
}

function readIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) return null;
  return [...new Set(value as string[])].slice(0, 500);
}

function cleanTags(value: unknown): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of Array.isArray(value) ? value : []) {
    if (typeof tag !== 'string') continue;
    const clean = tag.trim().slice(0, 40);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    tags.push(clean);
  }
  return tags.slice(0, 30);
}

export const mediaRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/media', { preHandler: requireAuth }, async () => {
    const rows = db.prepare('SELECT * FROM media ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return { media: rows.map(toMedia) };
  });

  app.post('/api/media', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a file to upload.' });

    const id = randomUUID();
    const ext = safeExtension(data.filename ?? '', data.mimetype);
    const temp = join(config.tmpDir, `${id}-source${ext}`);
    const final = join(config.mediaDir, `${id}-source${ext}`);
    const kind = kindForMime(data.mimetype);

    if (kind === 'other' || data.mimetype === 'image/svg+xml') {
      await data.file.resume();
      return reply.code(415).send({ error: 'Upload an image, video, or audio file. SVG uploads are not allowed.' });
    }

    await mkdir(config.mediaDir, { recursive: true });
    await pipeline(data.file, createWriteStream(temp));
    if (data.file.truncated) {
      await rm(temp, { force: true });
      return reply.code(413).send({ error: 'That file is larger than the upload limit.' });
    }
    await rename(temp, final);
    const size = await stat(final).then((value) => value.size).catch(() => 0);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO media (id, filename, original_name, mime_type, kind, size, width, height, duration, status, error, thumb_filename, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, NULL, NULL, ?)`,
    ).run(
      id,
      `${id}-source${ext}`,
      (data.filename ?? 'upload').slice(0, 500),
      data.mimetype,
      kind,
      size,
      kind === 'video' ? 'processing' : 'ready',
      now,
    );

    const media = toMedia(db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown>);
    if (kind === 'video') enqueueTranscode(id);
    if (kind === 'image') void generateImageThumbnail(id);
    emitWebhook('media.uploaded', { id, originalName: media.originalName, kind: media.kind, size: media.size });
    return reply.code(201).send({ media });
  });

  // Replaces the file behind an existing media item. The id stays the same, so every
  // slide, playlist, and sign that uses it shows the new file.
  app.post('/api/media/:id/replace', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });
    const previous = toMedia(row);
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a file to upload.' });
    const kind = kindForMime(data.mimetype);
    if (kind !== previous.kind || data.mimetype === 'image/svg+xml') {
      await data.file.resume();
      const article = /^[aeiou]/.test(previous.kind) ? 'an' : 'a';
      return reply.code(415).send({ error: `Replace ${article} ${previous.kind} with another ${previous.kind} file so it keeps working everywhere it is used.` });
    }
    const ext = safeExtension(data.filename ?? '', data.mimetype);
    const stamp = Date.now().toString(36);
    const filename = `${id}-${stamp}-source${ext}`;
    const temp = join(config.tmpDir, filename);
    await mkdir(config.mediaDir, { recursive: true });
    await pipeline(data.file, createWriteStream(temp));
    if (data.file.truncated) {
      await rm(temp, { force: true });
      return reply.code(413).send({ error: 'That file is larger than the upload limit.' });
    }
    await removeMediaFiles(previous);
    await rename(temp, join(config.mediaDir, filename));
    const size = await stat(join(config.mediaDir, filename)).then((value) => value.size).catch(() => 0);
    const query = request.query as { keepName?: string };
    db.prepare(
      `UPDATE media SET filename = ?, mime_type = ?, size = ?, width = 0, height = 0, duration = 0,
         status = ?, error = NULL, thumb_filename = NULL, trim_start = 0, trim_end = 0, original_name = ? WHERE id = ?`,
    ).run(
      filename,
      data.mimetype,
      size,
      kind === 'video' ? 'processing' : 'ready',
      query.keepName === '0' ? (data.filename ?? previous.originalName).slice(0, 500) : previous.originalName,
      id,
    );
    if (kind === 'video') enqueueTranscode(id);
    if (kind === 'image') await generateImageThumbnail(id);
    return { media: toMedia(db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown>) };
  });

  app.get('/api/media/:id', { preHandler: requireAuth }, async (request, reply) => {
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get((request.params as { id: string }).id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });
    return { media: toMedia(row) };
  });

  app.get('/api/media/:id/file', { preHandler: requireAuth }, async (request, reply) => {
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get((request.params as { id: string }).id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });
    const media = toMedia(row);
    const path = mediaPath(media);
    if (!existsSync(path)) return reply.code(404).send({ error: 'The media file is missing.' });

    // Revalidate cheaply so a replaced file shows up right away.
    const etag = `"${media.filename}-${media.size}"`;
    reply.header('ETag', etag);
    reply.header('Cache-Control', 'private, no-cache');
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    const stream = mediaStream(media, request.headers.range);
    reply.header('Accept-Ranges', 'bytes');
    if (stream.partial) {
      reply.code(206);
      reply.header('Content-Range', `bytes ${stream.start}-${stream.end}/${stream.size}`);
      reply.header('Content-Length', stream.end - stream.start + 1);
    }
    return reply.type(media.mimeType).send(stream.stream);
  });

  app.get('/api/media/:id/thumb', { preHandler: requireAuth }, async (request, reply) => {
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get((request.params as { id: string }).id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });
    const media = toMedia(row);
    const path = thumbPath(media);
    if (!existsSync(path)) return reply.code(404).send({ error: 'No thumbnail available.' });
    const etag = `"thumb-${media.filename}-${media.thumbFilename ?? ''}"`;
    reply.header('ETag', etag);
    reply.header('Cache-Control', 'private, no-cache');
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type(media.thumbFilename ? 'image/jpeg' : media.mimeType).send(createReadStream(path));
  });

  app.patch('/api/media/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });
    const body = (request.body ?? {}) as {
      name?: unknown;
      tags?: unknown;
      folder?: unknown;
      trimStart?: unknown;
      trimEnd?: unknown;
    };
    if (body.name === undefined && body.tags === undefined && body.folder === undefined && body.trimStart === undefined && body.trimEnd === undefined) {
      return reply.code(400).send({ error: 'Send a name, tags, folder, or trim points to update.' });
    }
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 500) : '';
      if (!name) return reply.code(400).send({ error: 'Media needs a name.' });
      db.prepare('UPDATE media SET original_name = ? WHERE id = ?').run(name, id);
    }
    if (body.tags !== undefined && !Array.isArray(body.tags)) {
      return reply.code(400).send({ error: 'Send tags as an array of strings.' });
    }
    const tags = body.tags === undefined
      ? null
      : [
          ...new Set(
            (body.tags as unknown[])
              .filter((tag): tag is string => typeof tag === 'string')
              .map((tag) => tag.trim().slice(0, 40))
              .filter(Boolean),
          ),
        ].slice(0, 30);
    const folder = typeof body.folder === 'string' ? normalizeFolderPath(body.folder) : null;
    const media = toMedia(row);
    let trimStart: number | null = null;
    let trimEnd: number | null = null;
    if (typeof body.trimStart === 'number' && Number.isFinite(body.trimStart)) {
      trimStart = Math.min(media.duration || Number.MAX_SAFE_INTEGER, Math.max(0, body.trimStart));
    }
    if (typeof body.trimEnd === 'number' && Number.isFinite(body.trimEnd)) {
      trimEnd = Math.min(media.duration || Number.MAX_SAFE_INTEGER, Math.max(0, body.trimEnd));
    }
    if (trimStart !== null && trimEnd !== null && trimEnd > 0 && trimEnd <= trimStart) {
      return reply.code(400).send({ error: 'Trim out must be after trim in.' });
    }
    if (tags !== null) db.prepare('UPDATE media SET tags = ? WHERE id = ?').run(JSON.stringify(tags), id);
    if (folder !== null) db.prepare('UPDATE media SET folder = ? WHERE id = ?').run(folder, id);
    if (trimStart !== null) db.prepare('UPDATE media SET trim_start = ? WHERE id = ?').run(trimStart, id);
    if (trimEnd !== null) db.prepare('UPDATE media SET trim_end = ? WHERE id = ?').run(trimEnd, id);
    return { media: toMedia(db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown>) };
  });

  app.patch('/api/media/bulk', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as {
      ids?: unknown;
      tags?: unknown;
      addTags?: unknown;
      removeTags?: unknown;
      folder?: unknown;
    };
    const ids = readIds(body.ids);
    if (!ids) return reply.code(400).send({ error: 'Send ids as an array of media IDs.' });
    if (ids.length === 0) return reply.code(400).send({ error: 'Choose at least one media item.' });
    // tags replaces the whole list; addTags and removeTags change it item by item.
    const replaceTags = body.tags === undefined ? null : cleanTags(body.tags);
    const addTags = body.addTags === undefined ? [] : cleanTags(body.addTags);
    const removeTags = new Set(
      (body.removeTags === undefined ? [] : cleanTags(body.removeTags)).map((tag) => tag.toLowerCase()),
    );
    const folder = typeof body.folder === 'string' ? normalizeFolderPath(body.folder) : null;
    if (replaceTags === null && addTags.length === 0 && removeTags.size === 0 && folder === null) {
      return reply.code(400).send({ error: 'Send tags, addTags, removeTags, or folder to update.' });
    }
    const select = db.prepare('SELECT * FROM media WHERE id = ?');
    const updateTags = db.prepare('UPDATE media SET tags = ? WHERE id = ?');
    const updateFolder = db.prepare('UPDATE media SET folder = ? WHERE id = ?');
    const updated: unknown[] = [];
    transaction(() => {
      for (const id of ids) {
        const row = select.get(id) as Record<string, unknown> | undefined;
        if (!row) continue;
        if (replaceTags !== null || addTags.length > 0 || removeTags.size > 0) {
          let tags = replaceTags ?? toMedia(row).tags;
          for (const tag of addTags) {
            if (!tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) tags = [...tags, tag];
          }
          tags = tags.filter((tag) => !removeTags.has(tag.toLowerCase())).slice(0, 30);
          updateTags.run(JSON.stringify(tags), id);
        }
        if (folder !== null) updateFolder.run(folder, id);
        updated.push(toMedia(select.get(id) as Record<string, unknown>));
      }
    });
    return { ok: true, updated: updated.length, media: updated };
  });

  /**
   * Renames or moves a folder with everything inside it, subfolders included
   * ("Backgrounds/Xmas" → "Seasonal/Christmas"). An empty `to` takes the items out of the folder,
   * up into its parent.
   */
  app.post('/api/media/folders/rename', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as { from?: unknown; to?: unknown };
    const from = normalizeFolderPath(body.from);
    if (!from) return reply.code(400).send({ error: 'Choose a folder to rename.' });
    let to = normalizeFolderPath(body.to);
    if (body.to === '' || body.to === null) to = from.split('/').slice(0, -1).join('/');
    else if (!to) return reply.code(400).send({ error: 'The folder needs a name.' });
    if (to.toLowerCase() !== from.toLowerCase() && isInFolder(to, from)) {
      return reply.code(400).send({ error: 'A folder can’t move inside itself.' });
    }
    const rows = db.prepare("SELECT id, folder FROM media WHERE folder <> ''").all() as Array<{ id: string; folder: string }>;
    const update = db.prepare('UPDATE media SET folder = ? WHERE id = ?');
    let moved = 0;
    transaction(() => {
      for (const row of rows) {
        if (!isInFolder(row.folder, from)) continue;
        // Case-insensitive match: keep the rest of the stored path as it is.
        const next = renameFolderPath(row.folder, row.folder.slice(0, from.length), to);
        if (next !== row.folder) {
          update.run(next, row.id);
          moved += 1;
        }
      }
    });
    return { ok: true, moved, folder: to };
  });

  app.post('/api/media/bulk-delete', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const ids = readIds((request.body as { ids?: unknown } | undefined)?.ids);
    if (!ids) return reply.code(400).send({ error: 'Send ids as an array of media IDs.' });
    const deleted: string[] = [];
    const skipped: Array<{ id: string; name: string; reason: string }> = [];
    for (const id of ids) {
      const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!row) continue;
      const media = toMedia(row);
      const used = db
        .prepare('SELECT COUNT(*) AS count FROM service_items WHERE slides LIKE ?')
        .get(`%${id}%`) as { count: number };
      if (Number(used.count) > 0) {
        skipped.push({ id, name: media.originalName, reason: 'Used in a service' });
        continue;
      }
      db.prepare('DELETE FROM media WHERE id = ?').run(id);
      await removeMediaFiles(media);
      deleted.push(id);
    }
    return { deleted, skipped };
  });

  app.get('/api/media/:id/usage', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });
    const services = db
      .prepare(
        `SELECT DISTINCT s.id, s.title, s.service_date
         FROM service_items i JOIN services s ON s.id = i.service_id
         WHERE i.slides LIKE ? ORDER BY s.service_date DESC`,
      )
      .all(`%${id}%`) as Array<{ id: string; title: string; service_date: string }>;
    return {
      services: services.map((service) => ({
        id: String(service.id),
        title: String(service.title),
        serviceDate: String(service.service_date),
      })),
    };
  });

  app.delete('/api/media/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Media not found.' });

    const used = db
      .prepare("SELECT COUNT(*) AS count FROM service_items WHERE slides LIKE ?")
      .get(`%${id}%`) as { count: number };
    if (Number(used.count) > 0) {
      return reply.code(409).send({ error: 'This media is used in a service. Remove it from the service first.' });
    }

    const media = toMedia(row);
    db.prepare('DELETE FROM media WHERE id = ?').run(id);
    await removeMediaFiles(media);
    return { ok: true };
  });
};
