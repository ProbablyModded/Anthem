import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { Media, SignageLayout, SignageManifest, SignagePlaylist, SignageSign, Slide } from '@anthem/shared';
import {
  collectMediaIds,
  normalizeSignageElement,
  normalizeSignageLayout,
  normalizeSignagePlaylistItems,
  sanitizeSlides,
  wifiQrValue,
} from '@anthem/shared';
import { widgetData, widgetsFor } from '../signage-widgets.js';
import { config } from '../config.js';
import { db, settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { mediaStream } from '../media.js';
import { toMedia } from '../mappers.js';

interface ScreenRow {
  id: string;
  name: string;
  token: string;
  pair_code: string;
  slides: string;
  interval_seconds: number;
  show_clock: number;
  active: number;
  sign_id: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

interface StudioRow {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return typeof value === 'string' ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function toLayout(row: StudioRow & { data: string }): SignageLayout {
  const data = normalizeSignageLayout({ ...parseJson<Record<string, unknown>>(row.data, {}), name: row.name });
  return { ...data, id: row.id, createdAt: row.created_at, updatedAt: row.updated_at };
}

function toPlaylist(row: StudioRow & { items: string }): SignagePlaylist {
  return {
    id: row.id,
    name: row.name,
    items: normalizeSignagePlaylistItems(parseJson(row.items, [])),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSign(row: StudioRow & { layout_id: string | null; playlist_assignments: string }): SignageSign {
  const screenIds = (db.prepare('SELECT id FROM signage_screens WHERE sign_id = ?').all(row.id) as Array<{ id: string }>).map(
    (screen) => screen.id,
  );
  return {
    id: row.id,
    name: row.name,
    layoutId: row.layout_id ?? '',
    playlistAssignments: parseJson<Record<string, string>>(row.playlist_assignments, {}),
    screenIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function layoutById(id: string): SignageLayout | null {
  const row = db.prepare('SELECT * FROM signage_layouts WHERE id = ?').get(id) as (StudioRow & { data: string }) | undefined;
  return row ? toLayout(row) : null;
}

function playlistById(id: string): SignagePlaylist | null {
  const row = db.prepare('SELECT * FROM signage_playlists WHERE id = ?').get(id) as (StudioRow & { items: string }) | undefined;
  return row ? toPlaylist(row) : null;
}

function signById(id: string): SignageSign | null {
  const row = db.prepare('SELECT * FROM signage_signs WHERE id = ?').get(id) as
    | (StudioRow & { layout_id: string | null; playlist_assignments: string })
    | undefined;
  return row ? toSign(row) : null;
}

interface ResolvedSign {
  sign: SignageSign;
  layout: SignageLayout | null;
  playlists: Record<string, SignagePlaylist>;
}

function resolveSign(signId: string): ResolvedSign | null {
  const sign = signById(signId);
  if (!sign) return null;
  const layout = sign.layoutId ? layoutById(sign.layoutId) : null;
  const playlists: Record<string, SignagePlaylist> = {};
  for (const element of layout?.elements ?? []) {
    if (element.type !== 'playlist') continue;
    const playlistId = sign.playlistAssignments[element.id] || element.playlistId;
    const playlist = playlistId ? playlistById(playlistId) : null;
    if (playlist) playlists[element.id] = playlist;
  }
  return { sign, layout, playlists };
}

function signMediaIds(resolved: ResolvedSign): string[] {
  const ids = new Set<string>();
  for (const element of resolved.layout?.elements ?? []) if (element.type === 'media' && element.mediaId) ids.add(element.mediaId);
  for (const playlist of Object.values(resolved.playlists)) for (const item of playlist.items) ids.add(item.mediaId);
  return [...ids];
}

/** Strips secrets (the Wi-Fi password) and resolves the QR value for screens. */
function publicLayout(layout: SignageLayout): SignageLayout {
  return {
    ...layout,
    elements: layout.elements.map((element) =>
      element.type === 'wifi' ? { ...element, qrValue: wifiQrValue(element), wifiPassword: '' } : element,
    ),
  };
}

async function manifestFor(row: ScreenRow): Promise<SignageManifest | null> {
  const resolved = row.sign_id ? resolveSign(row.sign_id) : null;
  if (!resolved) return null;
  const layout = resolved.layout ? publicLayout(resolved.layout) : null;
  const widgets = layout ? await widgetsFor(layout.elements) : {};
  // The version changes whenever the sign, its layout, or a playlist changes.
  const version = createHash('sha1')
    .update(
      JSON.stringify([
        resolved.sign.updatedAt,
        resolved.layout?.updatedAt,
        Object.values(resolved.playlists).map((playlist) => playlist.updatedAt),
        row.name,
      ]),
    )
    .digest('hex')
    .slice(0, 16);
  return {
    version,
    screen: { id: row.id, name: row.name },
    churchName: settings.get('churchName', 'Anthem Church'),
    sign: { id: resolved.sign.id, name: resolved.sign.name },
    layout,
    playlists: resolved.playlists,
    widgets,
  };
}

function touchSigns(where: string, value: string) {
  // Bumping updated_at changes each affected screen's manifest version.
  db.prepare(`UPDATE signage_signs SET updated_at = ? WHERE ${where}`).run(new Date().toISOString(), value);
}

function screenRow(id: string): ScreenRow | undefined {
  return db.prepare('SELECT * FROM signage_screens WHERE id = ?').get(id) as ScreenRow | undefined;
}

function screenByToken(token: string): ScreenRow | undefined {
  return db.prepare('SELECT * FROM signage_screens WHERE token = ? AND active = 1').get(token) as
    | ScreenRow
    | undefined;
}

function slidesFor(row: ScreenRow): Slide[] {
  try {
    return sanitizeSlides(JSON.parse(row.slides || '[]'));
  } catch {
    return [];
  }
}

function mediaFor(row: ScreenRow): Media[] {
  const slides = slidesFor(row);
  const ids = new Set(slides.flatMap((slide) => collectMediaIds(slide)));
  const sign = row.sign_id ? resolveSign(row.sign_id) : null;
  if (sign) for (const id of signMediaIds(sign)) ids.add(id);
  if (ids.size === 0) return [];
  return (db.prepare('SELECT * FROM media').all() as Record<string, unknown>[])
    .map(toMedia)
    .filter((media) => ids.has(media.id));
}

function payload(row: ScreenRow, includeMedia = true) {
  return {
    id: row.id,
    name: row.name,
    token: row.token,
    url: `${config.publicUrl.replace(/\/+$/, '')}/signage/${row.token}`,
    pairCode: row.pair_code,
    slides: slidesFor(row),
    intervalSeconds: Number(row.interval_seconds) || 10,
    showClock: Number(row.show_clock) === 1,
    active: Number(row.active) === 1,
    signId: row.sign_id ?? '',
    lastSeenAt: row.last_seen_at,
    online: Boolean(row.last_seen_at && Date.now() - new Date(row.last_seen_at).getTime() < 2 * 60 * 1000),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(includeMedia ? { media: mediaFor(row) } : {}),
  };
}

function uniquePairCode(): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (!db.prepare('SELECT id FROM signage_screens WHERE pair_code = ?').get(code)) return code;
  }
  return String(Date.now()).slice(-6);
}

export const signageRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/signage', { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare('SELECT * FROM signage_screens ORDER BY updated_at DESC')
      .all() as unknown as ScreenRow[];
    return {
      screens: rows.map((row) => ({
        ...payload(row, false),
        slideCount: slidesFor(row).length,
      })),
    };
  });

  app.post('/api/signage', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; slides?: unknown; intervalSeconds?: unknown; showClock?: unknown };
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 160) : 'Lobby signage';
    const slides = body.slides === undefined ? [] : sanitizeSlides(body.slides);
    const id = randomUUID();
    const now = new Date().toISOString();
    const token = randomBytes(18).toString('base64url');
    const pairCode = uniquePairCode();
    db.prepare(
      `INSERT INTO signage_screens (id, name, token, pair_code, slides, interval_seconds, show_clock, active, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      id,
      name,
      token,
      pairCode,
      JSON.stringify(slides),
      Math.max(3, Math.min(300, Number(body.intervalSeconds) || 10)),
      body.showClock === false ? 0 : 1,
      request.user!.id,
      now,
      now,
    );
    return reply.code(201).send({ screen: payload(screenRow(id)!) });
  });

  app.get('/api/signage/:id', { preHandler: requireAuth }, async (request, reply) => {
    const row = screenRow((request.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'Signage screen not found.' });
    return { screen: payload(row) };
  });

  app.patch('/api/signage/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = screenRow(id);
    if (!row) return reply.code(404).send({ error: 'Signage screen not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const updates: string[] = [];
    const values: Array<string | number | null> = [];
    if (typeof body.name === 'string' && body.name.trim()) {
      updates.push('name = ?');
      values.push(body.name.trim().slice(0, 160));
    }
    if (body.slides !== undefined) {
      updates.push('slides = ?');
      values.push(JSON.stringify(sanitizeSlides(body.slides)));
    }
    if (body.intervalSeconds !== undefined) {
      updates.push('interval_seconds = ?');
      values.push(Math.max(3, Math.min(300, Number(body.intervalSeconds) || 10)));
    }
    if (typeof body.showClock === 'boolean') {
      updates.push('show_clock = ?');
      values.push(body.showClock ? 1 : 0);
    }
    if (typeof body.active === 'boolean') {
      updates.push('active = ?');
      values.push(body.active ? 1 : 0);
    }
    if (typeof body.signId === 'string') {
      const signId = body.signId && signById(body.signId) ? body.signId : null;
      if (body.signId && !signId) return reply.code(400).send({ error: 'That sign no longer exists.' });
      updates.push('sign_id = ?');
      values.push(signId);
    }
    if (body.rotate === true) {
      updates.push('token = ?', 'pair_code = ?');
      values.push(randomBytes(18).toString('base64url'), uniquePairCode());
    }
    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    updates.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);
    db.prepare(`UPDATE signage_screens SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return { screen: payload(screenRow(id)!) };
  });

  app.delete('/api/signage/:id', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    db.prepare('DELETE FROM signage_screens WHERE id = ?').run((request.params as { id: string }).id);
    return { ok: true };
  });

  app.post('/api/signage/pair', async (request, reply) => {
    const body = (request.body ?? {}) as { code?: unknown };
    const code = typeof body.code === 'string' ? body.code.replace(/\D/g, '').slice(0, 6) : '';
    if (code.length !== 6) return reply.code(400).send({ error: 'Enter the six-digit code from Anthem.' });
    const row = db.prepare('SELECT * FROM signage_screens WHERE pair_code = ? AND active = 1').get(code) as
      | ScreenRow
      | undefined;
    if (!row) return reply.code(404).send({ error: 'That signage code is not valid.' });
    return { token: row.token, name: row.name };
  });

  app.get('/api/signage/public/:token', async (request, reply) => {
    const row = screenByToken((request.params as { token: string }).token);
    if (!row) return reply.code(404).send({ error: 'This signage screen is unavailable.' });
    db.prepare('UPDATE signage_screens SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    const screen = { ...payload(row, false) } as Record<string, unknown>;
    delete screen.pairCode;
    return {
      screen,
      media: mediaFor(row),
      churchName: settings.get('churchName', 'Anthem Church'),
      manifest: await manifestFor(row),
    };
  });

  // ---- Signage studio: layouts, playlists, signs ------------------------------------------

  app.get('/api/signage/studio', { preHandler: requireAuth }, async () => {
    const layouts = (db.prepare('SELECT * FROM signage_layouts ORDER BY name COLLATE NOCASE').all() as unknown as Array<
      StudioRow & { data: string }
    >).map(toLayout);
    const playlists = (db.prepare('SELECT * FROM signage_playlists ORDER BY name COLLATE NOCASE').all() as unknown as Array<
      StudioRow & { items: string }
    >).map(toPlaylist);
    const signs = (db.prepare('SELECT * FROM signage_signs ORDER BY name COLLATE NOCASE').all() as unknown as Array<
      StudioRow & { layout_id: string | null; playlist_assignments: string }
    >).map(toSign);
    return { layouts, playlists, signs };
  });

  app.post('/api/signage/layouts', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = normalizeSignageLayout(request.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO signage_layouts (id, name, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      data.name,
      JSON.stringify(data),
      now,
      now,
    );
    return reply.code(201).send({ layout: layoutById(id) });
  });

  app.put('/api/signage/layouts/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!layoutById(id)) return reply.code(404).send({ error: 'Layout not found.' });
    const data = normalizeSignageLayout(request.body);
    db.prepare('UPDATE signage_layouts SET name = ?, data = ?, updated_at = ? WHERE id = ?').run(
      data.name,
      JSON.stringify(data),
      new Date().toISOString(),
      id,
    );
    return { layout: layoutById(id) };
  });

  app.delete('/api/signage/layouts/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const used = db.prepare('SELECT name FROM signage_signs WHERE layout_id = ?').all(id) as Array<{ name: string }>;
    if (used.length > 0) {
      return reply.code(409).send({ error: `This layout is used by ${used.map((sign) => sign.name).join(', ')}. Change those signs first.` });
    }
    db.prepare('DELETE FROM signage_layouts WHERE id = ?').run(id);
    return { ok: true };
  });

  app.post('/api/signage/playlists', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; items?: unknown };
    const id = randomUUID();
    const now = new Date().toISOString();
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 160) : 'New playlist';
    db.prepare('INSERT INTO signage_playlists (id, name, items, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      name,
      JSON.stringify(normalizeSignagePlaylistItems(body.items)),
      now,
      now,
    );
    return reply.code(201).send({ playlist: playlistById(id) });
  });

  app.put('/api/signage/playlists/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = playlistById(id);
    if (!existing) return reply.code(404).send({ error: 'Playlist not found.' });
    const body = (request.body ?? {}) as { name?: unknown; items?: unknown };
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 160) : existing.name;
    db.prepare('UPDATE signage_playlists SET name = ?, items = ?, updated_at = ? WHERE id = ?').run(
      name,
      JSON.stringify(normalizeSignagePlaylistItems(body.items)),
      new Date().toISOString(),
      id,
    );
    return { playlist: playlistById(id) };
  });

  app.delete('/api/signage/playlists/:id', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    const { id } = request.params as { id: string };
    db.prepare('DELETE FROM signage_playlists WHERE id = ?').run(id);
    // Signs that pointed at it simply fall back to the layout's default playlist.
    touchSigns('playlist_assignments LIKE ?', `%${id}%`);
    return { ok: true };
  });

  const saveSign = (id: string, body: Record<string, unknown>, isNew: boolean) => {
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 160) : 'New sign';
    const layoutId = typeof body.layoutId === 'string' && layoutById(body.layoutId) ? body.layoutId : null;
    const assignments: Record<string, string> = {};
    if (body.playlistAssignments && typeof body.playlistAssignments === 'object') {
      for (const [elementId, playlistId] of Object.entries(body.playlistAssignments as Record<string, unknown>)) {
        if (typeof playlistId === 'string' && playlistId && playlistById(playlistId)) assignments[elementId.slice(0, 64)] = playlistId;
      }
    }
    const now = new Date().toISOString();
    if (isNew) {
      db.prepare(
        'INSERT INTO signage_signs (id, name, layout_id, playlist_assignments, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, name, layoutId, JSON.stringify(assignments), now, now);
    } else {
      db.prepare('UPDATE signage_signs SET name = ?, layout_id = ?, playlist_assignments = ?, updated_at = ? WHERE id = ?').run(
        name,
        layoutId,
        JSON.stringify(assignments),
        now,
        id,
      );
    }
    if (Array.isArray(body.screenIds)) {
      const screenIds = body.screenIds.filter((value): value is string => typeof value === 'string');
      // A screen plays at most one sign: assigning here replaces any earlier sign.
      db.prepare('UPDATE signage_screens SET sign_id = NULL WHERE sign_id = ?').run(id);
      const assign = db.prepare('UPDATE signage_screens SET sign_id = ?, updated_at = ? WHERE id = ?');
      for (const screenId of screenIds) assign.run(id, now, screenId);
    }
    return signById(id);
  };

  app.post('/api/signage/signs', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const sign = saveSign(randomUUID(), (request.body ?? {}) as Record<string, unknown>, true);
    return reply.code(201).send({ sign });
  });

  app.put('/api/signage/signs/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!signById(id)) return reply.code(404).send({ error: 'Sign not found.' });
    return { sign: saveSign(id, (request.body ?? {}) as Record<string, unknown>, false) };
  });

  app.delete('/api/signage/signs/:id', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    const { id } = request.params as { id: string };
    db.prepare('UPDATE signage_screens SET sign_id = NULL WHERE sign_id = ?').run(id);
    db.prepare('DELETE FROM signage_signs WHERE id = ?').run(id);
    return { ok: true };
  });

  app.post('/api/signage/elements/preview', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const element = normalizeSignageElement(request.body);
    const data = await widgetData(element, (request.query as { refresh?: string }).refresh === '1');
    if (!data) return reply.code(400).send({ error: 'Add a location or a calendar address first.' });
    return { data };
  });

  app.get('/api/signage/:id/manifest', { preHandler: requireAuth }, async (request, reply) => {
    const row = screenRow((request.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'Signage screen not found.' });
    return { manifest: await manifestFor(row), media: mediaFor(row) };
  });

  app.get('/api/signage/public/:token/media/:mediaId', async (request, reply) => {
    const row = screenByToken((request.params as { token: string }).token);
    if (!row) return reply.code(404).send({ error: 'This signage screen is unavailable.' });
    const { mediaId } = request.params as { token: string; mediaId: string };
    if (!mediaFor(row).some((media) => media.id === mediaId)) {
      return reply.code(404).send({ error: 'Media not found.' });
    }
    const mediaRow = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as
      | Record<string, unknown>
      | undefined;
    if (!mediaRow) return reply.code(404).send({ error: 'Media not found.' });
    const media = toMedia(mediaRow);
    if (!existsSync(join(config.mediaDir, media.filename))) {
      return reply.code(404).send({ error: 'The media file is missing.' });
    }
    const etag = `"${media.filename}-${media.size}"`;
    reply.header('ETag', etag);
    reply.header('Access-Control-Allow-Origin', '*');
    // Screens revalidate (cheap 304s) so replaced media updates, and still play from cache offline.
    reply.header('Cache-Control', 'no-cache');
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
};
