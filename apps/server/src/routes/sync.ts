import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import AdmZip from 'adm-zip';
import type { FastifyPluginAsync } from 'fastify';
import type { ServiceItem, SnapshotPayload } from '@anthem/shared';
import { config } from '../config.js';
import { db, settings, transaction } from '../db.js';
import { requireRole } from '../auth.js';
import { mediaPath } from '../media.js';
import { toSong } from '../mappers.js';

function cleanName(value: string): string {
  return basename(value).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200) || 'file';
}

function bundleFor(serviceId: string): Buffer {
  const snapshotRow = db
    .prepare('SELECT * FROM snapshots WHERE service_id = ? ORDER BY version DESC, created_at DESC LIMIT 1')
    .get(serviceId) as Record<string, unknown> | undefined;
  if (!snapshotRow) throw new Error('Publish the service before syncing it.');
  const payload = JSON.parse(String(snapshotRow.payload ?? '{}')) as SnapshotPayload;
  if (!payload.service || !Array.isArray(payload.items)) throw new Error('The latest snapshot is invalid.');

  const songIds = [...new Set(payload.items.map((item) => item.sourceId).filter((id): id is string => Boolean(id)))];
  const songs = songIds
    .map((id) => db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown> | undefined)
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .map(toSong);

  const zip = new AdmZip();
  zip.addFile(
    'bundle.json',
    Buffer.from(
      JSON.stringify(
        {
          version: 1,
          createdAt: new Date().toISOString(),
          snapshot: payload,
          songs,
        },
        null,
        2,
      ),
    ),
  );
  for (const media of payload.media ?? []) {
    const path = mediaPath(media);
    if (existsSync(path)) zip.addLocalFile(path, `media/${media.id}`, media.filename);
    if (media.thumbFilename) {
      const thumb = join(config.mediaDir, basename(media.thumbFilename));
      if (existsSync(thumb)) zip.addLocalFile(thumb, `media/${media.id}`, media.thumbFilename);
    }
  }
  for (const font of payload.fonts ?? []) {
    const path = join(config.fontsDir, basename(font.filename));
    if (existsSync(path)) zip.addLocalFile(path, `fonts/${font.id}`, font.filename);
  }
  return zip.toBuffer();
}

export const syncRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/sync/settings', { preHandler: requireRole('admin') }, async () => ({
    url: settings.get('cloudSyncUrl', ''),
    tokenSet: Boolean(settings.get('cloudSyncToken', '')),
    lastSyncAt: settings.get('cloudSyncLastAt', ''),
  }));

  app.put('/api/sync/settings', { preHandler: requireRole('admin') }, async (request) => {
    const body = (request.body ?? {}) as { url?: unknown; token?: unknown };
    if (typeof body.url === 'string') settings.set('cloudSyncUrl', body.url.trim().replace(/\/+$/, '').slice(0, 500));
    if (typeof body.token === 'string') settings.set('cloudSyncToken', body.token.trim().slice(0, 500));
    return {
      url: settings.get('cloudSyncUrl', ''),
      tokenSet: Boolean(settings.get('cloudSyncToken', '')),
      lastSyncAt: settings.get('cloudSyncLastAt', ''),
    };
  });

  app.post('/api/sync/push', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as { serviceId?: unknown };
    const serviceId = typeof body.serviceId === 'string' ? body.serviceId : '';
    const target = settings.get('cloudSyncUrl', '');
    const token = settings.get('cloudSyncToken', '');
    if (!serviceId) return reply.code(400).send({ error: 'Choose a published service to sync.' });
    if (!target || !token) return reply.code(400).send({ error: 'Configure a cloud sync target and token first.' });
    let bundle: Buffer;
    try {
      bundle = bundleFor(serviceId);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not build the sync bundle.' });
    }
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bundle)], { type: 'application/zip' }), 'anthem-sync.zip');
    try {
      const response = await fetch(`${target.replace(/\/+$/, '')}/api/sync/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(120000),
      });
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        return reply.code(502).send({ error: payload?.error ?? `Remote server returned ${response.status}.` });
      }
      settings.set('cloudSyncLastAt', new Date().toISOString());
      return { ok: true, remote: payload };
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'Cloud sync failed.' });
    }
  });

  app.post('/api/sync/import', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose an Anthem sync bundle.' });
    const temp = join(config.tmpDir, `sync-${randomUUID()}.zip`);
    await mkdir(config.tmpDir, { recursive: true });
    await pipeline(data.file, createWriteStream(temp));
    try {
      const zip = new AdmZip(temp);
      const entry = zip.getEntry('bundle.json');
      if (!entry) return reply.code(400).send({ error: 'That file is not an Anthem sync bundle.' });
      const bundle = JSON.parse(entry.getData().toString('utf8')) as {
        snapshot?: SnapshotPayload;
        songs?: ReturnType<typeof toSong>[];
      };
      const payload = bundle.snapshot;
      if (!payload?.service || !Array.isArray(payload.items)) {
        return reply.code(400).send({ error: 'The sync bundle is missing a published service.' });
      }
      const service = payload.service;
      const now = new Date().toISOString();
      const mediaCount = await importMedia(zip, payload);
      await importFonts(zip, payload);
      transaction(() => {
        for (const song of bundle.songs ?? []) {
          const existing = db.prepare('SELECT id FROM songs WHERE id = ?').get(song.id);
          if (existing) {
            db.prepare(
              `UPDATE songs SET title = ?, author = ?, ccli = ?, copyright = ?, song_key = ?, tempo = ?, sections = ?, arrangement = ?, updated_at = ? WHERE id = ?`,
            ).run(
              song.title,
              song.author,
              song.ccli,
              song.copyright,
              song.songKey,
              song.tempo,
              JSON.stringify(song.sections),
              JSON.stringify(song.arrangement),
              now,
              song.id,
            );
          } else {
            db.prepare(
              `INSERT INTO songs (id, title, author, ccli, copyright, song_key, tempo, sections, arrangement, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).run(
              song.id,
              song.title,
              song.author,
              song.ccli,
              song.copyright,
              song.songKey,
              song.tempo,
              JSON.stringify(song.sections),
              JSON.stringify(song.arrangement),
              song.createdAt || now,
              song.updatedAt || now,
            );
          }
        }

        const existing = db.prepare('SELECT id FROM services WHERE id = ?').get(service.id);
        if (existing) {
          db.prepare(
            `UPDATE services SET title = ?, service_date = ?, service_time = ?, status = 'ready', notes = ?,
             version = ?, published_version = ?, spotify_playlist_id = ?, spotify_playlist_name = ?, updated_at = ? WHERE id = ?`,
          ).run(
            service.title,
            service.serviceDate,
            service.serviceTime,
            service.notes,
            service.version,
            service.version,
            service.spotifyPlaylistId ?? '',
            service.spotifyPlaylistName ?? '',
            now,
            service.id,
          );
          db.prepare('DELETE FROM service_items WHERE service_id = ?').run(service.id);
        } else {
          db.prepare(
            `INSERT INTO services (id, title, service_date, service_time, status, notes, version, published_version, spotify_playlist_id, spotify_playlist_name, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            service.id,
            service.title,
            service.serviceDate,
            service.serviceTime,
            service.notes,
            service.version,
            service.version,
            service.spotifyPlaylistId ?? '',
            service.spotifyPlaylistName ?? '',
            request.user!.id,
            service.createdAt || now,
            now,
          );
        }

        const insertItem = db.prepare(
          `INSERT OR REPLACE INTO service_items (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const item of payload.items as ServiceItem[]) {
          insertItem.run(
            item.id,
            service.id,
            item.position,
            item.section,
            item.type,
            item.title,
            item.sourceId,
            JSON.stringify(item.slides),
            item.notes,
            JSON.stringify(item.meta ?? {}),
            item.createdAt || now,
            item.updatedAt || now,
          );
        }

        db.prepare('DELETE FROM snapshots WHERE service_id = ? AND version = ?').run(service.id, service.version);
        const snapshotId = randomUUID();
        db.prepare(
          'INSERT INTO snapshots (id, service_id, version, created_by, created_at, payload) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(snapshotId, service.id, service.version, request.user!.id, now, JSON.stringify(payload));
      });
      return {
        ok: true,
        serviceId: service.id,
        title: service.title,
        items: payload.items.length,
        media: mediaCount,
      };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not import the sync bundle.' });
    } finally {
      await rm(temp, { force: true });
    }
  });
};

async function importFonts(zip: AdmZip, payload: SnapshotPayload): Promise<void> {
  for (const font of payload.fonts ?? []) {
    if (db.prepare('SELECT id FROM fonts WHERE id = ?').get(font.id)) continue;
    const entry = zip.getEntry(`fonts/${font.id}/${font.filename}`);
    if (!entry) continue;
    await mkdir(config.fontsDir, { recursive: true });
    await writeFile(join(config.fontsDir, basename(font.filename)), entry.getData());
    db.prepare(
      'INSERT OR IGNORE INTO fonts (id, name, filename, mime_type, created_by, created_at) VALUES (?, ?, ?, ?, NULL, ?)',
    ).run(font.id, font.name, basename(font.filename), font.mimeType, font.createdAt || new Date().toISOString());
  }
}

async function importMedia(zip: AdmZip, payload: SnapshotPayload): Promise<number> {
  let imported = 0;
  for (const media of payload.media ?? []) {
    const existing = db.prepare('SELECT id FROM media WHERE id = ?').get(media.id);
    if (existing) continue;
    const entry = zip.getEntry(`media/${media.id}/${media.filename}`);
    if (!entry) continue;
    await mkdir(config.mediaDir, { recursive: true });
    await writeFile(join(config.mediaDir, cleanName(media.filename)), entry.getData());
    if (media.thumbFilename) {
      const thumbEntry = zip.getEntry(`media/${media.id}/${media.thumbFilename}`);
      if (thumbEntry) await writeFile(join(config.mediaDir, cleanName(media.thumbFilename)), thumbEntry.getData());
    }
    db.prepare(
      `INSERT OR IGNORE INTO media (id, filename, original_name, mime_type, kind, size, width, height, duration, status, error, thumb_filename, tags, folder, trim_start, trim_end, has_alpha, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', NULL, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      media.id,
      cleanName(media.filename),
      media.originalName,
      media.mimeType,
      media.kind,
      media.size,
      media.width,
      media.height,
      media.duration,
      media.thumbFilename,
      JSON.stringify(media.tags ?? []),
      media.folder ?? '',
      media.trimStart ?? 0,
      media.trimEnd ?? 0,
      media.hasAlpha ? 1 : 0,
      media.createdAt || new Date().toISOString(),
    );
    imported += 1;
  }
  return imported;
}
