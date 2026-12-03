import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import type {
  Service,
  ServiceItem,
  ServiceItemType,
  ServiceSection,
  Slide,
  SlideStyle,
  SnapshotPayload,
  Media,
} from '@anthem/shared';
import {
  collectServiceMediaIds,
  createSlide,
  createSlidesFromMedia,
  createSlidesFromScripture,
  reflowScriptureSlides,
  songItemMeta,
  applySlideStyle,
  resolveContentTemplateId,
  sanitizeDefaultContentTemplates,
  findSlideStyle,
  isBuiltInBackgroundId,
  sanitizeServiceSections,
  serviceSectionsFor,
  createSlidesFromSong,
  sanitizeSlides,
} from '@anthem/shared';
import { generateImageThumbnail, mediaStream } from '../media.js';
import { imageDimensions, parsePptx, PptxImportError, PPTX_MEDIA_PREFIX, remapPptxMedia, type PptxDeck } from '../pptx-import.js';
import { renderPptxToImages } from '../pptx-render.js';
import { config } from '../config.js';
import { db, settings, transaction } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { toComment, toCustomFont, toMedia, toService, toServiceItem, toSnapshot, toSong } from '../mappers.js';
import { notifyMentions } from '../notify.js';
import { emitWebhook } from '../webhooks.js';
import { broadcastItemUpdate, broadcastServiceUpdate } from './presence.js';
import { emitChange } from '../realtime.js';
import { defaultContentTemplates, defaultServiceTime, requireSignoff } from './settings.js';

const itemTypes: ServiceItemType[] = ['song', 'scripture', 'media', 'slides', 'note'];
const itemSections: ServiceSection[] = ['pre', 'warmup', 'service', 'post'];

function isItemType(value: unknown): value is ServiceItemType {
  return typeof value === 'string' && itemTypes.includes(value as ServiceItemType);
}

function isSection(value: unknown): value is ServiceSection {
  return typeof value === 'string' && itemSections.includes(value as ServiceSection);
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
}

function serviceRow(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM services WHERE id = ?').get(id) as Record<string, unknown> | undefined;
}

function serviceById(id: string): Service | null {
  const row = serviceRow(id);
  return row ? toService(row) : null;
}

function bumpService(id: string): void {
  db.prepare('UPDATE services SET version = version + 1, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    id,
  );
}

export function itemsFor(id: string): ServiceItem[] {
  const rows = db.prepare('SELECT * FROM service_items WHERE service_id = ? ORDER BY position ASC').all(id) as Record<
    string,
    unknown
  >[];
  return rows.map((row) => {
    const item = toServiceItem(row);
    if (item.type !== 'song' || !item.sourceId) return item;

    // Older service items may predate the song component metadata. Hydrate it
    // from the linked library song so the arrangement editor can still show
    // Verse/Chorus/Bridge components and map their slides to stable section IDs.
    const songRow = db.prepare('SELECT * FROM songs WHERE id = ?').get(item.sourceId) as
      | Record<string, unknown>
      | undefined;
    if (!songRow) return item;
    const song = toSong(songRow);
    const defaults = songItemMeta(song);
    const storedGroups = Array.isArray(item.meta?.songGroups) ? item.meta.songGroups : [];
    const storedArrangements = Array.isArray(item.meta?.arrangements) ? item.meta.arrangements : [];
    const arrangements = storedArrangements.length > 0 ? storedArrangements : defaults.arrangements;
    const storedArrangementId = typeof item.meta?.arrangementId === 'string' ? item.meta.arrangementId : '';
    item.meta = {
      ...item.meta,
      songGroups: storedGroups.length > 0 ? storedGroups : defaults.songGroups,
      arrangements,
      arrangementId: arrangements.some((entry) => entry.id === storedArrangementId)
        ? storedArrangementId
        : defaults.arrangementId,
      songId: item.meta?.songId ?? song.id,
    };
    return item;
  });
}

function itemRow(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM service_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
}

function getMedia(id: string): Media | null {
  const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? toMedia(row) : null;
}

/** A saved (custom) theme restyles generated slides fully: placement, fonts, transition, background. */
function withThemeStyle(slides: Slide[], themeId: string): Slide[] {
  const style = findSlideStyle(themeId);
  return style && (!style.builtIn || style.customized) ? slides.map((slide) => applySlideStyle(slide, style)) : slides;
}

/**
 * The content template a new item starts with: the one the request names, otherwise the service's
 * own template for the item's type, otherwise the default from Settings. `contentTemplateId: null`
 * asks for none. Templates are not stored on items.
 */
function contentTemplateFor(type: ServiceItemType, body: Record<string, unknown>, serviceMeta?: Record<string, unknown>): SlideStyle | null {
  if (type === 'note' || body.contentTemplateId === null) return null;
  const id = typeof body.contentTemplateId === 'string' ? body.contentTemplateId : resolveContentTemplateId(type, serviceMeta, defaultContentTemplates());
  return id ? (findSlideStyle(id) ?? null) : null;
}

function buildSlidesForNewItem(
  type: ServiceItemType,
  body: Record<string, unknown>,
  sourceId: string | null,
  themeId: string,
  contentTemplate: SlideStyle | null = null,
) {
  if (Array.isArray(body.slides) && body.slides.length > 0) return sanitizeSlides(body.slides);
  // The item's content template restyles generated slides (text only changes for UPPERCASE templates).
  const withSavedStyle = (slides: Slide[], styleId: string) => {
    const styled = withThemeStyle(slides, styleId);
    return contentTemplate ? styled.map((slide) => applySlideStyle(slide, contentTemplate)) : styled;
  };

  const generationOptions = {
    maxLines: typeof body.maxLines === 'number' ? body.maxLines : undefined,
    maxChars: typeof body.maxChars === 'number' ? body.maxChars : undefined,
    verticalAlign:
      body.verticalAlign === 'top' || body.verticalAlign === 'bottom' ? body.verticalAlign : 'middle',
    align: body.textAlign === 'left' || body.textAlign === 'right' ? body.textAlign : 'center',
  } as const;

  if (type === 'song' && sourceId) {
    const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(sourceId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const song = toSong(row);
    return withSavedStyle(createSlidesFromSong(song, themeId, generationOptions), themeId);
  }

  if (type === 'media' && sourceId) {
    const media = getMedia(sourceId);
    if (!media) return null;
    // Media slides keep their picture: only a background-free template restyles their text.
    const slides = createSlidesFromMedia(media, themeId);
    return contentTemplate?.kind === 'template' ? slides.map((slide) => applySlideStyle(slide, contentTemplate)) : slides;
  }

  if (type === 'scripture') {
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const text = typeof body.text === 'string' ? body.text : '';
    if (text.trim()) {
      const slides = withSavedStyle(createSlidesFromScripture(reference || 'Scripture', text, themeId, generationOptions), themeId);
      // Split by lines at the text box width, the same way the editor and presenter reflow it.
      return generationOptions.maxLines
        ? reflowScriptureSlides(slides, { linesPerSlide: generationOptions.maxLines, text })
        : slides;
    }
  }

  if (type === 'note') return [];

  return withSavedStyle([createSlide(themeId)], themeId);
}

function shareToken(serviceId: string): string | null {
  const row = db.prepare('SELECT token FROM share_links WHERE service_id = ?').get(serviceId) as
    | { token: string }
    | undefined;
  return row?.token ?? null;
}

/**
 * Publishes a service's current draft as a new snapshot (what presenters download). Used by the
 * Publish button and by live sync, which publishes changes automatically (see livesync.ts).
 */
export function publishService(
  id: string,
  userId: string,
): { status: number; body: unknown; reason?: 'signoff' | 'media'; version?: number } {
  const service = serviceById(id);
  if (!service) return { status: 404, body: { error: 'Service not found.' } };
  const items = itemsFor(id);
  if (items.length === 0) return { status: 400, body: { error: 'Add at least one item before publishing.' } };

  // "Require sign-off for changes": someone must have signed off since the latest change.
  if (requireSignoff()) {
    const fresh = db
      .prepare('SELECT COUNT(*) AS count FROM service_approvals WHERE service_id = ? AND created_at >= ?')
      .get(id, service.updatedAt) as { count: number };
    if (Number(fresh.count) === 0) {
      return { status: 409, body: { error: 'This service needs a sign-off after its latest changes before it can be published.' }, reason: 'signoff' };
    }
  }

  const mediaIds = collectServiceMediaIds(items);
  // The countdown video lives in the service's section settings, not on a slide.
  const countdownMedia = serviceSectionsFor(service, items).countdown;
  if (countdownMedia.enabled && countdownMedia.mediaId && !mediaIds.includes(countdownMedia.mediaId)) mediaIds.push(countdownMedia.mediaId);
  const media: Media[] = [];
  const notReady: string[] = [];
  for (const mediaId of mediaIds) {
    // Built-in backgrounds ship with the web app and the presenter; they are not library media.
    if (isBuiltInBackgroundId(mediaId)) continue;
    const item = getMedia(mediaId);
    if (!item) {
      notReady.push('A media file referenced by this service is missing.');
      continue;
    }
    if (item.status !== 'ready') notReady.push(`${item.originalName} is still ${item.status}.`);
    media.push(item);
  }
  if (notReady.length > 0) return { status: 409, body: { error: notReady.join(' ') }, reason: 'media' };

  const now = new Date().toISOString();
  const fontRows = db.prepare('SELECT * FROM fonts ORDER BY name COLLATE NOCASE ASC').all() as Record<string, unknown>[];
  const payload: SnapshotPayload = {
    service: { ...service, status: 'ready', publishedVersion: service.version, updatedAt: now },
    items,
    media,
    fonts: fontRows.map(toCustomFont),
    churchName: settings.get('churchName', 'Anthem Church'),
    createdAt: now,
  };
  const snapshotId = randomUUID();
  transaction(() => {
    db.prepare(
      'INSERT INTO snapshots (id, service_id, version, created_by, created_at, payload) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(snapshotId, id, service.version, userId, now, JSON.stringify(payload));
    db.prepare("UPDATE services SET published_version = ?, status = 'ready', updated_at = ? WHERE id = ?").run(
      service.version,
      now,
      id,
    );

    // CCLI usage is recorded at publish time so the church can report the
    // songs it actually presented, even if the service is edited later.
    const usage = db.prepare(
      `INSERT INTO song_usage (id, service_id, service_date, service_title, song_id, title, author, ccli, used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(service_id, song_id) DO UPDATE SET
         service_date = excluded.service_date,
         service_title = excluded.service_title,
         title = excluded.title,
         author = excluded.author,
         ccli = excluded.ccli,
         used_at = excluded.used_at`,
    );
    const seen = new Set<string>();
    for (const item of items) {
      if (item.type !== 'song' || !item.sourceId || seen.has(item.sourceId)) continue;
      seen.add(item.sourceId);
      const songRow = db.prepare('SELECT * FROM songs WHERE id = ?').get(item.sourceId) as
        | Record<string, unknown>
        | undefined;
      if (!songRow) continue;
      const song = toSong(songRow);
      usage.run(
        randomUUID(),
        id,
        service.serviceDate,
        service.title,
        song.id,
        song.title,
        song.author,
        song.ccli,
        now,
      );
    }
  });

  const row = db.prepare('SELECT * FROM snapshots WHERE id = ?').get(snapshotId) as Record<string, unknown>;
  const snapshotResult = toSnapshot(row);
  emitWebhook('service.published', {
    serviceId: id,
    title: service.title,
    version: service.version,
    serviceDate: service.serviceDate,
  });
  return { status: 200, body: { snapshot: snapshotResult, service: serviceById(id) }, version: service.version };
}

export const serviceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/services/:id/share', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return { token: shareToken(id) };
  });

  app.post('/api/services/:id/share', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!serviceById(id)) return reply.code(404).send({ error: 'Service not found.' });
    const body = (request.body ?? {}) as { rotate?: unknown };
    const existing = shareToken(id);
    if (existing && body.rotate !== true) return { token: existing };

    const token = randomBytes(18).toString('base64url');
    db.prepare(
      `INSERT INTO share_links (token, service_id, created_by, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(service_id) DO UPDATE SET token = excluded.token, created_by = excluded.created_by, created_at = excluded.created_at`,
    ).run(token, id, request.user!.id, new Date().toISOString());
    return { token };
  });

  app.delete('/api/services/:id/share', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    const { id } = request.params as { id: string };
    db.prepare('DELETE FROM share_links WHERE service_id = ?').run(id);
    return { ok: true };
  });

  app.get('/api/share/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    const row = db
      .prepare('SELECT service_id FROM share_links WHERE token = ?')
      .get(token) as { service_id: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'This share link is no longer available.' });
    const service = serviceById(row.service_id);
    if (!service) return reply.code(404).send({ error: 'This service is no longer available.' });
    const mediaIds = new Set(collectServiceMediaIds(itemsFor(service.id)));
    const media = (db.prepare('SELECT * FROM media').all() as Record<string, unknown>[])
      .map(toMedia)
      .filter((item) => mediaIds.has(item.id));
    return {
      service,
      items: itemsFor(service.id),
      media,
      churchName: settings.get('churchName', 'Anthem Church'),
    };
  });

  app.get('/api/share/:token/media/:mediaId', async (request, reply) => {
    const { token, mediaId } = request.params as { token: string; mediaId: string };
    const row = db
      .prepare('SELECT service_id FROM share_links WHERE token = ?')
      .get(token) as { service_id: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'This share link is no longer available.' });
    const mediaIds = new Set(collectServiceMediaIds(itemsFor(row.service_id)));
    if (!mediaIds.has(mediaId)) return reply.code(404).send({ error: 'Media not found.' });
    const mediaRow = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as
      | Record<string, unknown>
      | undefined;
    if (!mediaRow) return reply.code(404).send({ error: 'Media not found.' });
    const media = toMedia(mediaRow);
    if (!existsSync(join(config.mediaDir, media.filename))) {
      return reply.code(404).send({ error: 'The media file is missing.' });
    }
    const stream = mediaStream(media, request.headers.range);
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'private, max-age=300');
    if (stream.partial) {
      reply.code(206);
      reply.header('Content-Range', `bytes ${stream.start}-${stream.end}/${stream.size}`);
      reply.header('Content-Length', stream.end - stream.start + 1);
    }
    return reply.type(media.mimeType).send(stream.stream);
  });

  app.get('/api/templates', { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare('SELECT * FROM service_templates ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    return {
      templates: rows.map((row) => {
        let itemCount = 0;
        try {
          const parsed = JSON.parse(String(row.items ?? '[]'));
          itemCount = Array.isArray(parsed) ? parsed.length : 0;
        } catch {
          itemCount = 0;
        }
        return {
          id: String(row.id),
          title: String(row.title),
          notes: String(row.notes ?? ''),
          itemCount,
          createdAt: String(row.created_at),
        };
      }),
    };
  });

  app.post('/api/services/:id/template', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const service = serviceById(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });
    const body = (request.body ?? {}) as { title?: unknown };
    const items = itemsFor(id).map((item) => ({
      position: item.position,
      section: item.section,
      type: item.type,
      title: item.title,
      sourceId: item.sourceId,
      slides: item.slides,
      notes: item.notes,
      meta: item.meta,
    }));
    const templateId = randomUUID();
    const templateTitle = (typeof body.title === 'string' && body.title.trim() ? body.title.trim() : service.title).slice(0, 300);
    db.prepare(
      'INSERT INTO service_templates (id, title, notes, items, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      templateId,
      templateTitle,
      service.notes,
      JSON.stringify(items),
      request.user!.id,
      new Date().toISOString(),
    );
    return reply.code(201).send({ template: { id: templateId, title: templateTitle, itemCount: items.length } });
  });

  app.post('/api/templates/:id/create', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const template = db.prepare('SELECT * FROM service_templates WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!template) return reply.code(404).send({ error: 'Template not found.' });
    const body = (request.body ?? {}) as { title?: unknown; serviceDate?: unknown; serviceTime?: unknown };
    const serviceId = randomUUID();
    const now = new Date().toISOString();
    const title =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 300) : String(template.title);
    const serviceDate =
      typeof body.serviceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.serviceDate)
        ? body.serviceDate
        : new Date().toISOString().slice(0, 10);
    // Unset = the church's default start time (Settings); an explicit '' keeps it blank.
    const serviceTime = isTime(body.serviceTime) ? body.serviceTime : body.serviceTime === '' ? '' : defaultServiceTime();
    let items: Array<Record<string, unknown>> = [];
    try {
      const parsed = JSON.parse(String(template.items ?? '[]'));
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }

    transaction(() => {
      db.prepare(
        `INSERT INTO services
         (id, title, service_date, service_time, status, notes, version, published_version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'draft', ?, 1, NULL, ?, ?, ?)`,
      ).run(
        serviceId,
        title,
        serviceDate,
        serviceTime,
        String(template.notes ?? ''),
        request.user!.id,
        now,
        now,
      );
      const insert = db.prepare(
        `INSERT INTO service_items
         (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      items.forEach((item, index) => {
        insert.run(
          randomUUID(),
          serviceId,
          index,
          isSection(item.section) ? item.section : 'service',
          isItemType(item.type) ? item.type : 'slides',
          String(item.title ?? 'Untitled item').slice(0, 300),
          typeof item.sourceId === 'string' ? item.sourceId : null,
          JSON.stringify(Array.isArray(item.slides) ? sanitizeSlides(item.slides) : []),
          String(item.notes ?? '').slice(0, 20000),
          JSON.stringify(item.meta && typeof item.meta === 'object' ? item.meta : {}),
          now,
          now,
        );
      });
    });

    return reply.code(201).send({ service: serviceById(serviceId) });
  });

  app.delete('/api/templates/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const result = db.prepare('DELETE FROM service_templates WHERE id = ?').run((request.params as { id: string }).id);
    if (Number(result.changes) === 0) return reply.code(404).send({ error: 'Template not found.' });
    return { ok: true };
  });

  app.get('/api/services', { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare('SELECT * FROM services ORDER BY service_date DESC, created_at DESC')
      .all() as Record<string, unknown>[];
    return { services: rows.map(toService) };
  });

  app.post('/api/services', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 300) : 'Untitled service';
    const serviceDate =
      typeof body.serviceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.serviceDate)
        ? body.serviceDate
        : new Date().toISOString().slice(0, 10);
    // Unset = the church's default start time (Settings); an explicit '' keeps it blank.
    const serviceTime = isTime(body.serviceTime) ? body.serviceTime : body.serviceTime === '' ? '' : defaultServiceTime();
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO services
       (id, title, service_date, service_time, status, notes, version, published_version, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'draft', ?, 1, NULL, ?, ?, ?)`,
    ).run(
      id,
      title,
      serviceDate,
      serviceTime,
      typeof body.notes === 'string' ? body.notes.slice(0, 10000) : '',
      request.user!.id,
      now,
      now,
    );

    emitWebhook('service.created', { serviceId: id, title, serviceDate });
    return reply.code(201).send({ service: serviceById(id) });
  });

  app.get('/api/services/:id', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const service = serviceById(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });
    const comments = db
      .prepare(
        `SELECT c.*, u.name AS user_name FROM comments c JOIN users u ON u.id = c.user_id
         WHERE c.service_id = ? ORDER BY c.created_at ASC`,
      )
      .all(id) as Record<string, unknown>[];
    const approvals = db
      .prepare(
        `SELECT a.*, u.name AS user_name FROM service_approvals a JOIN users u ON u.id = a.user_id
         WHERE a.service_id = ? ORDER BY a.created_at ASC`,
      )
      .all(id) as Record<string, unknown>[];
    return {
      service,
      items: itemsFor(id),
      comments: comments.map(toComment),
      approvals: approvals.map((row) => ({
        userId: String(row.user_id),
        userName: String(row.user_name ?? ''),
        note: String(row.note ?? ''),
        createdAt: String(row.created_at),
      })),
    };
  });

  app.post('/api/services/:id/import/pdf', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const service = serviceById(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });

    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a PDF file exported from PowerPoint, Keynote, or Google Slides.' });
    const buffer = await data.toBuffer();
    if (buffer.length === 0) return reply.code(400).send({ error: 'That PDF is empty.' });
    if (buffer.length > 64 * 1024 * 1024) return reply.code(413).send({ error: 'PDF imports are limited to 64 MB.' });

    const importId = randomUUID();
    const tempPath = join(config.tmpDir, `${importId}.pdf`);
    await writeFile(tempPath, buffer);

    let pageImages: Uint8Array[] = [];
    try {
      const { pdf } = await import('pdf-to-img');
      const document = await pdf(tempPath, { scale: 2 });
      if (document.length > 200) {
        return reply.code(413).send({ error: 'That PDF has more than 200 pages. Split it into smaller presentations.' });
      }
      for await (const page of document) pageImages.push(page);
    } catch (error) {
      return reply.code(400).send({
        error: `Could not read that PDF. Try exporting it again from PowerPoint or Google Slides. ${
          error instanceof Error ? error.message : ''
        }`.trim(),
      });
    } finally {
      await rm(tempPath, { force: true });
    }

    if (pageImages.length === 0) return reply.code(400).send({ error: 'That PDF has no pages.' });

    const baseTitle =
      (data.filename ?? 'Presentation').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 280) ||
      'Presentation';
    const now = new Date().toISOString();
    const mediaRows: Media[] = [];
    const slides: Slide[] = [];

    for (const [index, image] of pageImages.entries()) {
      const mediaId = randomUUID();
      const filename = `${mediaId}.png`;
      const bytes = Buffer.from(image);
      await writeFile(join(config.mediaDir, filename), bytes);
      const width = bytes.length >= 24 && bytes.toString('ascii', 1, 4) === 'PNG' ? bytes.readUInt32BE(16) : 0;
      const height = bytes.length >= 24 && bytes.toString('ascii', 1, 4) === 'PNG' ? bytes.readUInt32BE(20) : 0;
      db.prepare(
        `INSERT INTO media
         (id, filename, original_name, mime_type, kind, size, width, height, duration, status, error, thumb_filename, created_at)
         VALUES (?, ?, ?, 'image/png', 'image', ?, ?, ?, 0, 'ready', NULL, NULL, ?)`,
      ).run(mediaId, filename, `${baseTitle} — slide ${index + 1}`.slice(0, 500), bytes.length, width, height, now);
      const media = toMedia(db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Record<string, unknown>);
      mediaRows.push(media);
      slides.push(
        createSlide('midnight', {
          label: `${baseTitle} ${index + 1}`,
          background: { type: 'media', mediaId, fit: 'contain' },
          elements: [],
        }),
      );
    }

    const itemId = randomUUID();
    const position =
      Number(
        (
          db
            .prepare('SELECT COALESCE(MAX(position), -1) AS max FROM service_items WHERE service_id = ?')
            .get(id) as { max: number }
        ).max,
      ) + 1;
    db.prepare(
      `INSERT INTO service_items
       (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
       VALUES (?, ?, ?, 'service', 'slides', ?, NULL, ?, '', ?, ?, ?)`,
    ).run(
      itemId,
      id,
      position,
      baseTitle,
      JSON.stringify(slides),
      JSON.stringify({ source: 'pdf', pages: slides.length, originalName: data.filename ?? '' }),
      now,
      now,
    );
    bumpService(id);

    return reply.code(201).send({
      item: toServiceItem(itemRow(itemId)!),
      media: mediaRows,
      service: serviceById(id),
      pages: slides.length,
    });
  });

  app.post('/api/services/:id/import/pptx', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { mode } = request.query as { mode?: string };
    const asPictures = mode === 'pictures';
    const service = serviceById(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a .pptx PowerPoint file.' });
    const buffer = await data.toBuffer();
    if (buffer.length === 0) return reply.code(400).send({ error: 'That PowerPoint file is empty.' });
    if (buffer.length > 64 * 1024 * 1024) return reply.code(413).send({ error: 'PowerPoint imports are limited to 64 MB.' });
    if (buffer.length >= 8 && buffer.readUInt32BE(0) === 0xd0cf11e0) {
      return reply.code(400).send({
        error: 'That is an old .ppt file. Open it in PowerPoint and save it as .pptx, or export it to PDF.',
      });
    }

    let deck: PptxDeck;
    try {
      deck = parsePptx(buffer);
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof PptxImportError ? error.message : 'Could not read that PowerPoint file.',
      });
    }
    if (deck.slides.length === 0) {
      return reply.code(400).send({ error: 'Every slide in that PowerPoint file is hidden. Unhide the slides you want, then import again.' });
    }
    if (deck.slides.length > 250) return reply.code(413).send({ error: 'PowerPoint imports are limited to 250 slides.' });

    const baseTitle =
      (data.filename ?? 'Presentation').replace(/\.pptx$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 280) ||
      'Presentation';
    const needsPictures = asPictures ? deck.slides.map((entry) => entry.number) : deck.slides.filter((entry) => entry.unsupported.length > 0).map((entry) => entry.number);
    let rendered: Uint8Array[] | null = null;
    if (needsPictures.length > 0) {
      rendered = await renderPptxToImages(buffer);
      // Only trust the pictures when they line up one-to-one with the visible slides.
      if (rendered && rendered.length !== deck.slides.length) rendered = null;
    }
    if (asPictures && !rendered) {
      return reply.code(422).send({
        error:
          'Importing PowerPoint as pictures needs LibreOffice on the Anthem server. Install LibreOffice, or export the deck to PDF in PowerPoint and import the PDF.',
      });
    }

    const now = new Date().toISOString();
    const mediaRows: Media[] = [];
    const storeImage = async (bytes: Buffer, mime: string, ext: string, name: string): Promise<string> => {
      const mediaId = randomUUID();
      const filename = `${mediaId}.${ext}`;
      await writeFile(join(config.mediaDir, filename), bytes);
      const { width, height } = imageDimensions(bytes);
      db.prepare(
        `INSERT INTO media
         (id, filename, original_name, mime_type, kind, size, width, height, duration, status, error, thumb_filename, created_at)
         VALUES (?, ?, ?, ?, 'image', ?, ?, ?, 0, 'ready', NULL, NULL, ?)`,
      ).run(mediaId, filename, name.slice(0, 500), mime, bytes.length, width, height, now);
      mediaRows.push(toMedia(db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Record<string, unknown>));
      void generateImageThumbnail(mediaId);
      return mediaId;
    };

    const slides: Slide[] = [];
    const mediaIds = new Map<string, string>();
    const warnings: string[] = [];
    let pictureSlides = 0;
    for (const [index, entry] of deck.slides.entries()) {
      const picture = rendered && needsPictures.includes(entry.number) ? rendered[index] : undefined;
      if (picture) {
        const mediaId = await storeImage(Buffer.from(picture), 'image/png', 'png', `${baseTitle} — slide ${entry.number}`);
        pictureSlides += 1;
        slides.push({ ...entry.slide, background: { type: 'media', mediaId, fit: 'contain' }, elements: [] });
        continue;
      }
      const refs = entry.slide.elements.flatMap((element) => (element.type === 'image' ? [element.mediaId] : []));
      if (entry.slide.background.type === 'media') refs.push(entry.slide.background.mediaId);
      for (const ref of refs) {
        const imagePath = ref.startsWith(PPTX_MEDIA_PREFIX) ? ref.slice(PPTX_MEDIA_PREFIX.length) : '';
        const image = imagePath ? deck.images.get(imagePath) : undefined;
        if (!image || mediaIds.has(imagePath)) continue;
        const ext = image.path.split('.').pop()?.toLowerCase() ?? 'png';
        const name = `${baseTitle} — ${image.path.split('/').pop()}`;
        mediaIds.set(imagePath, await storeImage(image.data, image.mime, ext === 'jpeg' ? 'jpg' : ext, name));
      }
      slides.push(remapPptxMedia(entry.slide, mediaIds));
      if (entry.unsupported.length > 0) {
        warnings.push(`Slide ${entry.number}: ${entry.unsupported.join(', ')} could not be converted.`);
      }
    }
    if (warnings.length > 0) {
      warnings.push(
        'Those slides were imported as close as possible. For an exact copy, install LibreOffice on the Anthem server (it is used automatically), or export those slides to PDF and import the PDF.',
      );
    }
    if (deck.hiddenSkipped > 0) {
      warnings.unshift(`${deck.hiddenSkipped} hidden slide${deck.hiddenSkipped === 1 ? ' was' : 's were'} skipped.`);
    }

    const itemId = randomUUID();
    const position =
      Number(
        (
          db
            .prepare('SELECT COALESCE(MAX(position), -1) AS max FROM service_items WHERE service_id = ?')
            .get(id) as { max: number }
        ).max,
      ) + 1;
    db.prepare(
      `INSERT INTO service_items
       (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
       VALUES (?, ?, ?, 'service', 'slides', ?, NULL, ?, '', ?, ?, ?)`,
    ).run(
      itemId,
      id,
      position,
      baseTitle,
      JSON.stringify(slides),
      JSON.stringify({
        source: 'pptx',
        pages: slides.length,
        originalName: data.filename ?? '',
        pictureSlides,
        aspect: `${deck.slideWidth}x${deck.slideHeight}`,
      }),
      now,
      now,
    );
    bumpService(id);

    return reply.code(201).send({
      item: toServiceItem(itemRow(itemId)!),
      media: mediaRows,
      service: serviceById(id),
      pages: slides.length,
      editableSlides: slides.length - pictureSlides,
      pictureSlides,
      warnings,
    });
  });

  app.post('/api/services/:id/duplicate', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const source = serviceById(id);
    if (!source) return reply.code(404).send({ error: 'Service not found.' });

    const newId = randomUUID();
    const now = new Date().toISOString();
    const items = itemsFor(id);
    transaction(() => {
      db.prepare(
        `INSERT INTO services
         (id, title, service_date, service_time, status, notes, version, published_version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'draft', ?, 1, NULL, ?, ?, ?)`,
      ).run(
        newId,
        `${source.title} (copy)`.slice(0, 300),
        source.serviceDate,
        source.serviceTime,
        source.notes,
        request.user!.id,
        now,
        now,
      );
      const insertItem = db.prepare(
        `INSERT INTO service_items
         (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of items) {
        insertItem.run(
          randomUUID(),
          newId,
          item.position,
          item.section,
          item.type,
          item.title,
          item.sourceId,
          JSON.stringify(item.slides),
          item.notes,
          JSON.stringify(item.meta ?? {}),
          now,
          now,
        );
      }
    });

    return reply.code(201).send({ service: serviceById(newId) });
  });

  app.get('/api/services/:id/versions', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!serviceById(id)) return reply.code(404).send({ error: 'Service not found.' });
    const rows = db
      .prepare('SELECT * FROM snapshots WHERE service_id = ? ORDER BY version DESC, created_at DESC')
      .all(id) as Record<string, unknown>[];
    return {
      versions: rows.map((row) => {
        const snapshot = toSnapshot(row);
        return {
          id: snapshot.id,
          version: snapshot.version,
          createdBy: snapshot.createdBy,
          createdAt: snapshot.createdAt,
          itemCount: snapshot.payload.items.length,
          slideCount: snapshot.payload.items.reduce((total, item) => total + item.slides.length, 0),
        };
      }),
    };
  });

  app.post(
    '/api/services/:id/versions/:snapshotId/restore',
    { preHandler: requireRole('admin', 'editor') },
    async (request, reply) => {
      const { id, snapshotId } = request.params as { id: string; snapshotId: string };
      if (!serviceById(id)) return reply.code(404).send({ error: 'Service not found.' });
      const row = db
        .prepare('SELECT * FROM snapshots WHERE id = ? AND service_id = ?')
        .get(snapshotId, id) as Record<string, unknown> | undefined;
      if (!row) return reply.code(404).send({ error: 'That published version was not found.' });
      const snapshot = toSnapshot(row);
      const now = new Date().toISOString();

      transaction(() => {
        db.prepare('DELETE FROM service_items WHERE service_id = ?').run(id);
        const insertItem = db.prepare(
          `INSERT INTO service_items
           (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const item of snapshot.payload.items) {
          insertItem.run(
            randomUUID(),
            id,
            item.position,
            item.section,
            item.type,
            item.title,
            item.sourceId,
            JSON.stringify(item.slides),
            item.notes,
            JSON.stringify(item.meta ?? {}),
            now,
            now,
          );
        }
        db.prepare(
          "UPDATE services SET notes = ?, status = 'draft', version = version + 1, updated_at = ? WHERE id = ?",
        ).run(snapshot.payload.service.notes ?? '', now, id);
      });

      return { service: serviceById(id), items: itemsFor(id) };
    },
  );

  app.patch('/api/services/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!serviceById(id)) return reply.code(404).send({ error: 'Service not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const updates: string[] = [];
    const values: (string | number)[] = [];
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      values.push(body.title.trim().slice(0, 300));
    }
    if (typeof body.serviceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.serviceDate)) {
      updates.push('service_date = ?');
      values.push(body.serviceDate);
    }
    if (isTime(body.serviceTime) || body.serviceTime === '') {
      updates.push('service_time = ?');
      values.push(body.serviceTime);
    }
    if (typeof body.notes === 'string') {
      updates.push('notes = ?');
      values.push(body.notes.slice(0, 20000));
    }
    if (typeof body.spotifyPlaylistId === 'string' || body.spotifyPlaylistId === null) {
      updates.push('spotify_playlist_id = ?');
      values.push(typeof body.spotifyPlaylistId === 'string' ? body.spotifyPlaylistId.slice(0, 200) : '');
    }
    if (typeof body.spotifyPlaylistName === 'string' || body.spotifyPlaylistName === null) {
      updates.push('spotify_playlist_name = ?');
      values.push(typeof body.spotifyPlaylistName === 'string' ? body.spotifyPlaylistName.slice(0, 300) : '');
    }
    if (body.sections !== undefined || body.contentTemplates !== undefined) {
      // services.meta holds the service sections (Pre-Service, Countdown, Service, Post-Service) and
      // the service's own content templates per item type (overriding the defaults in Settings).
      const meta: Record<string, unknown> = { ...(serviceById(id)?.meta ?? {}) };
      if (body.sections !== undefined) meta.sections = sanitizeServiceSections(body.sections);
      if (body.contentTemplates !== undefined) {
        const templates = sanitizeDefaultContentTemplates(body.contentTemplates);
        if (Object.keys(templates).length > 0) meta.contentTemplates = templates;
        else delete meta.contentTemplates;
      }
      updates.push('meta = ?');
      values.push(JSON.stringify(meta));
    }
    if (['draft', 'in_review', 'ready', 'archived'].includes(String(body.status))) {
      updates.push('status = ?');
      values.push(String(body.status));
    }
    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    updates.push('version = version + 1');
    updates.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);
    db.prepare(`UPDATE services SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    const updated = serviceById(id);
    emitWebhook('service.updated', { serviceId: id, title: updated?.title, version: updated?.version });
    return { service: updated };
  });

  app.delete('/api/services/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = db.prepare('DELETE FROM services WHERE id = ?').run(id);
    if (Number(result.changes) === 0) return reply.code(404).send({ error: 'Service not found.' });
    return { ok: true };
  });

  /** "Duplicate from Pre-Service": copies every Pre-Service item into Post-Service (new items). */
  app.post('/api/services/:id/sections/copy-pre-to-post', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const service = serviceById(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });
    const items = itemsFor(id);
    const pre = items.filter((item) => item.section === 'pre');
    if (pre.length === 0) return reply.code(400).send({ error: 'There are no Pre-Service items to copy.' });
    const now = new Date().toISOString();
    let position = items.reduce((max, item) => Math.max(max, item.position), 0);
    const insert = db.prepare(
      `INSERT INTO service_items
       (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
       VALUES (?, ?, ?, 'post', ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    transaction(() => {
      for (const item of pre) {
        position += 1;
        insert.run(randomUUID(), id, position, item.type, item.title, item.sourceId, JSON.stringify(item.slides), item.notes, JSON.stringify(item.meta ?? {}), now, now);
      }
    });
    bumpService(id);
    return { items: itemsFor(id), service: serviceById(id) };
  });

  app.post('/api/services/:id/items', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const service = serviceById(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const type = isItemType(body.type) ? body.type : 'slides';
    const section = isSection(body.section) ? body.section : 'service';
    const sourceId = typeof body.sourceId === 'string' ? body.sourceId : null;
    const themeId = typeof body.themeId === 'string' ? body.themeId : 'midnight';
    const contentTemplate = contentTemplateFor(type, body, serviceById(id)?.meta);
    const slides = buildSlidesForNewItem(type, body, sourceId, themeId, contentTemplate);
    if (slides === null) return reply.code(400).send({ error: 'The selected library item was not found.' });

    let title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 300)
        : type === 'scripture'
          ? typeof body.reference === 'string' && body.reference.trim()
            ? body.reference.trim().slice(0, 300)
            : 'Scripture'
          : 'New item';

    const songRow =
      sourceId && type === 'song'
        ? (db.prepare('SELECT * FROM songs WHERE id = ?').get(sourceId) as Record<string, unknown> | undefined)
        : undefined;
    if (songRow) title = String(songRow.title);
    if (sourceId && type === 'media') {
      const media = getMedia(sourceId);
      if (media) title = media.originalName;
    }

    let meta =
      body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)
        ? (body.meta as Record<string, unknown>)
        : {};
    if (songRow) {
      meta = {
        ...meta,
        // Groups and arrangements travel with the item so they can switch live, even offline.
        ...songItemMeta(toSong(songRow)),
        songId: String(songRow.id),
        songKey: String(songRow.song_key ?? ''),
        tempo: String(songRow.tempo ?? ''),
        ccli: String(songRow.ccli ?? ''),
        copyright: String(songRow.copyright ?? ''),
      };
    }

    const itemId = randomUUID();
    const now = new Date().toISOString();
    const position = Number(
      (
        db
          .prepare('SELECT COALESCE(MAX(position), -1) AS max FROM service_items WHERE service_id = ?')
          .get(id) as { max: number }
      ).max,
    ) + 1;

    db.prepare(
      `INSERT INTO service_items
       (id, service_id, position, section, type, title, source_id, slides, notes, meta, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      itemId,
      id,
      position,
      section,
      type,
      title,
      sourceId,
      JSON.stringify(slides),
      typeof body.notes === 'string' ? body.notes.slice(0, 10000) : '',
      JSON.stringify(meta),
      now,
      now,
    );
    bumpService(id);

    return reply.code(201).send({ item: toServiceItem(itemRow(itemId)!), service: serviceById(id) });
  });

  app.post(
    '/api/services/:id/items/:itemId/refresh',
    { preHandler: requireRole('admin', 'editor') },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const row = itemRow(itemId);
      if (!row || String(row.service_id) !== id) return reply.code(404).send({ error: 'Service item not found.' });
      const item = toServiceItem(row);
      if (!item.sourceId) return reply.code(400).send({ error: 'This item is not linked to a library item.' });

      let slides: Slide[] | null = null;
      let title = item.title;
      let meta = item.meta;
      if (item.type === 'song') {
        const songRow = db.prepare('SELECT * FROM songs WHERE id = ?').get(item.sourceId) as
          | Record<string, unknown>
          | undefined;
        if (!songRow) return reply.code(400).send({ error: 'The source song was deleted from the library.' });
        const song = toSong(songRow);
        slides = createSlidesFromSong(song, 'midnight', {
          maxLines: typeof meta.maxLines === 'number' ? meta.maxLines : undefined,
          verticalAlign:
            meta.verticalAlign === 'top' || meta.verticalAlign === 'bottom' ? meta.verticalAlign : 'middle',
        });
        title = song.title;
        meta = { ...meta, ...songItemMeta(song), songId: song.id, songKey: song.songKey, tempo: song.tempo, ccli: song.ccli, copyright: song.copyright };
      } else if (item.type === 'media') {
        const media = getMedia(item.sourceId);
        if (!media) return reply.code(400).send({ error: 'The source media was deleted from the library.' });
        slides = createSlidesFromMedia(media, 'midnight');
        title = media.originalName;
      } else {
        return reply.code(400).send({ error: 'Only song and media items can refresh from the library.' });
      }
      // Regenerated slides get the service's template for this type, else the default (media: only a background-free template).
      const templateId = resolveContentTemplateId(item.type, serviceById(id)?.meta, defaultContentTemplates());
      const template = templateId ? findSlideStyle(templateId) : undefined;
      if (template && (item.type !== 'media' || template.kind === 'template')) {
        slides = slides.map((slide) => applySlideStyle(slide, template));
      }

      db.prepare('UPDATE service_items SET slides = ?, title = ?, meta = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(slides),
        title.slice(0, 300),
        JSON.stringify(meta),
        new Date().toISOString(),
        itemId,
      );
      bumpService(id);
      return { item: toServiceItem(itemRow(itemId)!), service: serviceById(id) };
    },
  );

  app.patch('/api/services/:id/items/:itemId', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string };
    const row = itemRow(itemId);
    if (!row || String(row.service_id) !== id) return reply.code(404).send({ error: 'Service item not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;

    if (typeof body.baseUpdatedAt === 'string' && body.baseUpdatedAt !== String(row.updated_at)) {
      return reply.code(409).send({
        error: 'This item changed somewhere else. Reload it before saving.',
        item: toServiceItem(row),
      });
    }

    const updates: string[] = [];
    const values: (string | number)[] = [];
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      values.push(body.title.trim().slice(0, 300));
    }
    if (isSection(body.section)) {
      updates.push('section = ?');
      values.push(body.section);
    }
    if (body.slides !== undefined) {
      updates.push('slides = ?');
      values.push(JSON.stringify(sanitizeSlides(body.slides)));
    }
    if (typeof body.notes === 'string') {
      updates.push('notes = ?');
      values.push(body.notes.slice(0, 20000));
    }
    if (body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)) {
      updates.push('meta = ?');
      values.push(JSON.stringify(body.meta));
    }
    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    updates.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(itemId);
    db.prepare(`UPDATE service_items SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    bumpService(id);
    const item = toServiceItem(itemRow(itemId)!);
    const service = serviceById(id);
    broadcastItemUpdate(id, request.user!.id, request.user!.name, item);
    if (service) broadcastServiceUpdate(id, request.user!.id, request.user!.name, service);
    return { item, service };
  });

  app.delete('/api/services/:id/items/:itemId', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string };
    const row = itemRow(itemId);
    if (!row || String(row.service_id) !== id) return reply.code(404).send({ error: 'Service item not found.' });
    db.prepare('DELETE FROM service_items WHERE id = ?').run(itemId);
    const remaining = db.prepare('SELECT id FROM service_items WHERE service_id = ? ORDER BY position ASC').all(id) as {
      id: string;
    }[];
    transaction(() => {
      remaining.forEach((item, index) => {
        db.prepare('UPDATE service_items SET position = ? WHERE id = ?').run(index, item.id);
      });
    });
    bumpService(id);
    return { ok: true, service: serviceById(id) };
  });

  // Musicians reorder the setlist from the band tablets too.
  app.put('/api/services/:id/items/order', { preHandler: requireRole('admin', 'editor', 'musician') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { ids?: unknown; sections?: unknown };
    if (!Array.isArray(body.ids) || body.ids.some((value) => typeof value !== 'string')) {
      return reply.code(400).send({ error: 'Send an ordered list of item ids.' });
    }
    const ids = body.ids as string[];
    const existing = db.prepare('SELECT id FROM service_items WHERE service_id = ?').all(id) as { id: string }[];
    const existingIds = new Set(existing.map((item) => item.id));
    if (ids.length !== existing.length || ids.some((itemId) => !existingIds.has(itemId))) {
      return reply.code(400).send({ error: 'The item list is out of date.' });
    }
    // Optional: items moved to another section in the same step (drag and drop between sections).
    const sections: Record<string, ServiceSection> = {};
    if (body.sections && typeof body.sections === 'object' && !Array.isArray(body.sections)) {
      for (const [itemId, section] of Object.entries(body.sections as Record<string, unknown>)) {
        if (!existingIds.has(itemId) || !isSection(section)) return reply.code(400).send({ error: 'Unknown item or section.' });
        sections[itemId] = section;
      }
    }
    transaction(() => {
      ids.forEach((itemId, index) => {
        db.prepare('UPDATE service_items SET position = ? WHERE id = ? AND service_id = ?').run(index, itemId, id);
      });
      const now = new Date().toISOString();
      for (const [itemId, section] of Object.entries(sections)) {
        db.prepare('UPDATE service_items SET section = ?, updated_at = ? WHERE id = ? AND service_id = ?').run(section, now, itemId, id);
      }
    });
    bumpService(id);
    emitChange({ type: 'service-order', id, ids, actorId: request.user!.id, actorName: request.user!.name });
    return { items: itemsFor(id), service: serviceById(id) };
  });

  app.post('/api/services/:id/comments', { preHandler: requireRole('admin', 'editor', 'viewer') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!serviceById(id)) return reply.code(404).send({ error: 'Service not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text) return reply.code(400).send({ error: 'Write a comment first.' });
    const commentId = randomUUID();
    const itemId = typeof body.itemId === 'string' ? body.itemId : null;
    db.prepare(
      'INSERT INTO comments (id, service_id, item_id, user_id, body, resolved, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    ).run(commentId, id, itemId, request.user!.id, text.slice(0, 5000), new Date().toISOString());
    const row = db
      .prepare('SELECT c.*, u.name AS user_name FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?')
      .get(commentId) as Record<string, unknown>;
    const comment = toComment(row);
    notifyMentions(text, `/services/${id}`, request.user!.id);
    emitWebhook('comment.created', { serviceId: id, comment });
    return reply.code(201).send({ comment });
  });

  app.post('/api/services/:id/approvals', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!serviceById(id)) return reply.code(404).send({ error: 'Service not found.' });
    if (!requireSignoff()) {
      return reply.code(409).send({ error: 'Sign-off is turned off in Settings, so no approval is needed.' });
    }
    const body = (request.body ?? {}) as { note?: unknown };
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO service_approvals (id, service_id, user_id, note, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(service_id, user_id) DO UPDATE SET note = excluded.note, created_at = excluded.created_at`,
    ).run(
      randomUUID(),
      id,
      request.user!.id,
      typeof body.note === 'string' ? body.note.slice(0, 2000) : '',
      now,
    );
    return {
      approval: {
        userId: request.user!.id,
        userName: request.user!.name,
        note: typeof body.note === 'string' ? body.note.slice(0, 2000) : '',
        createdAt: now,
      },
    };
  });

  app.delete('/api/services/:id/approvals', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    db.prepare('DELETE FROM service_approvals WHERE service_id = ? AND user_id = ?').run(id, request.user!.id);
    return { ok: true };
  });

  app.patch('/api/services/:id/comments/:commentId', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id, commentId } = request.params as { id: string; commentId: string };
    const body = (request.body ?? {}) as { resolved?: unknown };
    if (typeof body.resolved !== 'boolean') return reply.code(400).send({ error: 'Send resolved: true or false.' });
    db.prepare('UPDATE comments SET resolved = ? WHERE id = ? AND service_id = ?').run(body.resolved ? 1 : 0, commentId, id);
    return { ok: true };
  });

  app.post('/api/services/:id/publish', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = publishService(id, request.user!.id);
    if (result.status === 200 && result.version !== undefined) emitChange({ type: 'published', id, version: result.version, auto: false });
    return reply.code(result.status).send(result.body);
  });

  app.get('/api/services/:id/snapshot', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { version?: string };
    const row = query.version
      ? (db.prepare('SELECT * FROM snapshots WHERE service_id = ? AND version = ? ORDER BY created_at DESC LIMIT 1').get(
          id,
          Number(query.version),
        ) as Record<string, unknown> | undefined)
      : (db.prepare('SELECT * FROM snapshots WHERE service_id = ? ORDER BY version DESC, created_at DESC LIMIT 1').get(
          id,
        ) as Record<string, unknown> | undefined);
    if (!row) return reply.code(404).send({ error: 'No published snapshot for this service yet.' });
    return { snapshot: toSnapshot(row) };
  });
};
