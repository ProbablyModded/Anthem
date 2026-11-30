import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyPluginAsync } from 'fastify';
import type { BandChartSection, BandKeyRequest, ServiceItem, Song, SongArrangement } from '@anthem/shared';
import {
  arrangeSongSlides,
  chartInKey,
  chartToText,
  itemArrangementIdOf,
  itemSongArrangements,
  itemSongGroups,
  normalizeKeyName,
  parseChartText,
  safePathSegment,
  sanitizeSongSource,
  songCharts,
  toBandItem,
} from '@anthem/shared';
import { config } from '../config.js';
import { db, settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { toService, toServiceItem, toSong } from '../mappers.js';
import { emitChange, addChangeClient } from '../realtime.js';
import { scheduleAutoPublish, scheduleAutoPublishForSong, liveSyncEnabled } from '../livesync.js';
import { broadcastItemUpdate, broadcastServiceUpdate } from './presence.js';
import { itemsFor } from './services.js';
import { requireSignoff } from './settings.js';

const bandRoles = ['admin', 'editor', 'musician'] as const;

function songById(id: string): Song | null {
  const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? toSong(row) : null;
}

function bumpService(id: string): void {
  db.prepare('UPDATE services SET version = version + 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);
}

function itemFor(serviceId: string, itemId: string): ServiceItem | null {
  return itemsFor(serviceId).find((item) => item.id === itemId) ?? null;
}

/** Saves an item's meta (and slides) from a band edit, then tells every editor, presenter and tablet. */
function saveItem(serviceId: string, item: ServiceItem, changes: { slides?: ServiceItem['slides']; meta: Record<string, unknown> }, user: { id: string; name: string }) {
  const now = new Date().toISOString();
  if (changes.slides) {
    db.prepare('UPDATE service_items SET slides = ?, meta = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(changes.slides),
      JSON.stringify(changes.meta),
      now,
      item.id,
    );
  } else {
    db.prepare('UPDATE service_items SET meta = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(changes.meta), now, item.id);
  }
  bumpService(serviceId);
  const row = db.prepare('SELECT * FROM service_items WHERE id = ?').get(item.id) as Record<string, unknown>;
  const saved = toServiceItem(row);
  const serviceRow = db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) as Record<string, unknown> | undefined;
  broadcastItemUpdate(serviceId, user.id, user.name, saved);
  if (serviceRow) broadcastServiceUpdate(serviceId, user.id, user.name, toService(serviceRow));
  emitChange({ type: 'service', id: serviceId, actorId: user.id, actorName: user.name });
  scheduleAutoPublish(serviceId, user.id);
  return itemFor(serviceId, item.id) ?? saved;
}

function songFolder(ccliId: string, resource: string, key: string): string {
  return join(config.dataDir, 'song-files', safePathSegment(ccliId, 'unknown'), resource, resource === 'lyrics' ? '_' : safePathSegment(key, 'key'));
}

/** A SongSelect-style source for a song that has a CCLI number but was not imported (so files can be stored). */
function sourceFor(song: Song) {
  if (song.source) return song.source;
  const ccliId = song.ccli.replace(/\D/g, '');
  if (!ccliId) return null;
  return sanitizeSongSource({ provider: 'songselect', ccliId, keys: song.songKey ? [song.songKey] : [], defaultKey: song.songKey, files: [] });
}

function readKeyRequests(): BandKeyRequest[] {
  try {
    const parsed = JSON.parse(settings.get('bandKeyRequests', '[]'));
    return Array.isArray(parsed) ? (parsed as BandKeyRequest[]).filter((entry) => entry && typeof entry.id === 'string') : [];
  } catch {
    return [];
  }
}

/** Open requests only: a request ends once that key's PDF is stored. */
function openKeyRequests(): BandKeyRequest[] {
  const all = readKeyRequests();
  const open = all.filter((request) => {
    const song = songById(request.songId);
    if (!song) return false;
    return !song.source?.files.some((file) => file.resource === 'chords' && file.key === request.key && !(file as { format?: string }).format);
  });
  if (open.length !== all.length) settings.set('bandKeyRequests', JSON.stringify(open));
  return open;
}

export const bandRoutes: FastifyPluginAsync = async (app) => {
  /** The change feed every client listens to (see realtime.ts). */
  app.get('/api/events', { preHandler: requireAuth }, async (request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(`data: ${JSON.stringify({ type: 'hello', liveSync: liveSyncEnabled() })}\n\n`);
    const remove = addChangeClient(request.user!.id, reply.raw);
    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(': keep-alive\n\n');
      } catch {
        // The close handler cleans up.
      }
    }, 20000);
    request.raw.on('close', () => {
      clearInterval(heartbeat);
      remove();
    });
  });

  /** Upcoming services for the tablet's service picker (yesterday onward, plus the 5 most recent before). */
  app.get('/api/band/services', { preHandler: requireAuth }, async () => {
    const rows = db.prepare('SELECT * FROM services ORDER BY service_date DESC, service_time DESC LIMIT 200').all() as Record<string, unknown>[];
    const services = rows.map(toService);
    const cutoff = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const upcoming = services.filter((service) => service.serviceDate >= cutoff).reverse();
    const past = services.filter((service) => service.serviceDate < cutoff).slice(0, 5);
    return {
      services: [...upcoming, ...past].map((service) => ({
        id: service.id,
        title: service.title,
        serviceDate: service.serviceDate,
        serviceTime: service.serviceTime,
        version: service.version,
        publishedVersion: service.publishedVersion,
      })),
      liveSync: liveSyncEnabled(),
      signoffRequired: requireSignoff(),
    };
  });

  /** One service as the band sees it: the setlist with arrangements, plus every song in it. */
  app.get('/api/band/services/:id', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM services WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Service not found.' });
    const items = itemsFor(id).map(toBandItem);
    const songs: Record<string, Song> = {};
    for (const item of items) {
      if (item.songId && !songs[item.songId]) {
        const song = songById(item.songId);
        if (song) songs[song.id] = song;
      }
    }
    // Song components in the song's own order (Verse 1, Chorus, Verse 2…), not first-played order.
    for (const item of items) {
      const song = item.songId ? songs[item.songId] : undefined;
      if (!song) continue;
      const rank = new Map(song.sections.map((section, index) => [section.id, index]));
      item.groups = [...item.groups].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
    }
    return { service: toService(row), items, songs, liveSync: liveSyncEnabled() };
  });

  /**
   * Changes the order a song plays in for this service (drag and drop, ProPresenter style). The
   * slides are re-ordered on the server so the presenter shows the same thing. `baseOrder` is the
   * order the tablet started from: if someone else changed it meanwhile, nothing is saved and the
   * current item comes back (409) so the tablet can show it.
   */
  app.put('/api/band/services/:id/items/:itemId/arrangement', { preHandler: requireRole(...bandRoles) }, async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string };
    const item = itemFor(id, itemId);
    if (!item || item.type !== 'song') return reply.code(404).send({ error: 'Song not found in this service.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const groups = itemSongGroups(item);
    const known = new Set(groups.map((group) => group.id));
    const current = toBandItem(item);
    if (Array.isArray(body.baseOrder) && JSON.stringify(body.baseOrder) !== JSON.stringify(current.order)) {
      return reply.code(409).send({ error: 'Someone else just changed this arrangement.', item: current });
    }
    let arrangements: SongArrangement[] = itemSongArrangements(item);
    let activeId = itemArrangementIdOf(item);
    if (Array.isArray(body.arrangements)) {
      // Rename / delete: the client sends the list it wants (orders are re-validated).
      const list = (body.arrangements as unknown[])
        .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
        .slice(0, 20)
        .map((entry) => ({
          id: typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 64) : randomUUID(),
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 80) : 'Arrangement',
          order: (Array.isArray(entry.order) ? entry.order : []).filter((value): value is string => typeof value === 'string' && known.has(value)).slice(0, 200),
        }));
      if (list.length > 0) arrangements = list;
    }
    if (typeof body.arrangementId === 'string' && body.arrangementId) activeId = body.arrangementId.slice(0, 64);
    let order = Array.isArray(body.order)
      ? (body.order as unknown[]).filter((value): value is string => typeof value === 'string' && known.has(value)).slice(0, 200)
      : arrangements.find((entry) => entry.id === activeId)?.order ?? current.order;
    if (typeof body.name === 'string' && body.name.trim()) {
      activeId = randomUUID();
      arrangements = [...arrangements, { id: activeId, name: body.name.trim().slice(0, 80), order }];
    }
    if (!arrangements.some((entry) => entry.id === activeId)) {
      activeId = arrangements[0]?.id ?? 'default';
      order = arrangements[0]?.order ?? order;
    }
    if (order.length === 0) return reply.code(400).send({ error: 'An arrangement needs at least one section.' });
    arrangements = arrangements.map((entry) => (entry.id === activeId ? { ...entry, order } : entry));
    const slides = arrangeSongSlides(item.slides, order, groups);
    const saved = saveItem(id, item, { slides, meta: { ...item.meta, songGroups: groups, arrangements, arrangementId: activeId } }, request.user!);
    return { item: toBandItem(saved) };
  });

  /** The key the band plays a song in for this service (shared by every tablet). */
  app.put('/api/band/services/:id/items/:itemId/key', { preHandler: requireRole(...bandRoles) }, async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string };
    const item = itemFor(id, itemId);
    if (!item || item.type !== 'song') return reply.code(404).send({ error: 'Song not found in this service.' });
    const body = (request.body ?? {}) as { key?: unknown };
    const key = typeof body.key === 'string' ? normalizeKeyName(body.key).slice(0, 12) : '';
    const saved = saveItem(id, item, { meta: { ...item.meta, bandKey: key } }, request.user!);
    return { item: toBandItem(saved) };
  });

  /**
   * Replaces (or adds) a song's chord chart as text in one key. SongSelect songs keep it as their
   * chord chart for that key (and as a .txt next to the PDF); other songs keep the chords on their
   * sections, in the song's own key.
   */
  app.put('/api/band/songs/:id/chart', { preHandler: requireRole(...bandRoles) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const song = songById(id);
    if (!song) return reply.code(404).send({ error: 'Song not found.' });
    const body = (request.body ?? {}) as { key?: unknown; text?: unknown };
    const text = typeof body.text === 'string' ? body.text.slice(0, 60000) : '';
    const key = typeof body.key === 'string' ? normalizeKeyName(body.key).slice(0, 12) : '';
    const sections = parseChartText(text);
    if (sections.length === 0) return reply.code(400).send({ error: 'The chart is empty.' });
    const now = new Date().toISOString();

    const source = song.source;
    // Charts as data on SongSelect songs need the chordCharts field (added with the SongSelect text import).
    const chartsSupported = Boolean(source && 'chordCharts' in (sanitizeSongSource(source) ?? {}));
    if (source && key && chartsSupported) {
      const folder = songFolder(source.ccliId, 'chords', key);
      await mkdir(folder, { recursive: true });
      const filename = safePathSegment(`chords-${key}.txt`, 'chords.txt');
      const header = [song.title, `Key: ${key}`, ''].join('\n');
      const content = `${header}\n${chartToText(sections)}\n`;
      await writeFile(join(folder, filename), content, 'utf8');
      const previous = source.files.find((file) => file.resource === 'chords' && file.key === key && (file as { format?: string }).format === 'text');
      const fileId = previous?.id ?? randomUUID();
      const file = {
        id: fileId,
        resource: 'chords',
        key,
        format: 'text',
        filename,
        mimeType: 'text/plain; charset=utf-8',
        size: Buffer.byteLength(content),
        sourceUrl: '',
        importedAt: now,
      };
      const charts = songCharts(song).filter((chart) => chart.key !== key);
      const chart = { key, sourceUrl: '', ccliId: source.ccliId, attribution: source.attribution, fileId, readAt: now, sections };
      const next = sanitizeSongSource({
        ...source,
        files: [...source.files.filter((entry) => entry.id !== fileId), file],
        chordCharts: [...charts, chart],
      });
      db.prepare('UPDATE songs SET source = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now, id);
    } else {
      // Chords on the song's own sections, matched by label, written in the song's key.
      const inSongKey = key && song.songKey ? chartInKey(sections, key, song.songKey) : sections;
      const byLabel = new Map<string, BandChartSection>();
      for (const entry of inSongKey) byLabel.set(entry.label.toLowerCase().replace(/[^a-z0-9]/g, ''), entry);
      let matched = 0;
      const nextSections = song.sections.map((section) => {
        const entry = byLabel.get(section.label.toLowerCase().replace(/[^a-z0-9]/g, ''));
        if (!entry) return section;
        matched += 1;
        return { ...section, chords: chartToText([{ label: '', lines: entry.lines }]) };
      });
      if (matched === 0) {
        return reply.code(400).send({ error: 'None of the chart’s section labels match this song’s sections (Verse 1, Chorus…).' });
      }
      db.prepare('UPDATE songs SET sections = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(nextSections), now, id);
    }
    emitChange({ type: 'song', id, actorId: request.user!.id, actorName: request.user!.name });
    scheduleAutoPublishForSong(id, request.user!.id);
    return { song: songById(id) };
  });

  /**
   * Replaces (or adds) a chord or lead sheet PDF in one key. The old file is removed, and the new
   * one gets a new id so every tablet and the presenter fetch it fresh.
   */
  app.post('/api/band/songs/:id/files', { preHandler: requireRole(...bandRoles) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const song = songById(id);
    if (!song) return reply.code(404).send({ error: 'Song not found.' });
    const source = sourceFor(song);
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a PDF.' });
    if (!source) {
      await data.file.resume();
      return reply.code(400).send({ error: 'Add the song’s CCLI number in the song library first, so its files have a place to go.' });
    }
    const field = (name: string) => {
      const value = (data.fields[name] as { value?: unknown } | undefined)?.value;
      return typeof value === 'string' ? value : '';
    };
    const resource = field('resource') === 'lead' ? 'lead' : 'chords';
    const key = normalizeKeyName(field('key')).slice(0, 12);
    if (!key) {
      await data.file.resume();
      return reply.code(400).send({ error: 'Pick the key this PDF is in.' });
    }
    const isPdf = (data.mimetype || '').includes('pdf') || /\.pdf$/i.test(data.filename ?? '');
    if (!isPdf) {
      await data.file.resume();
      return reply.code(400).send({ error: 'Chord and lead sheets must be PDFs.' });
    }
    const filename = safePathSegment(data.filename ?? '', `${resource}-${key}.pdf`);
    const folder = songFolder(source.ccliId, resource, key);
    await mkdir(folder, { recursive: true });
    const temp = join(config.tmpDir, `${randomUUID()}-bandfile`);
    await pipeline(data.file, createWriteStream(temp));
    if (data.file.truncated) {
      await rm(temp, { force: true });
      return reply.code(413).send({ error: 'That file is larger than the upload limit.' });
    }
    const replaced = source.files.filter((file) => file.resource === resource && file.key === key && !(file as { format?: string }).format);
    for (const old of replaced) {
      if (old.filename !== filename) await rm(join(folder, safePathSegment(old.filename, 'file')), { force: true }).catch(() => undefined);
    }
    await rename(temp, join(folder, filename));
    const size = await stat(join(folder, filename)).then((value) => value.size).catch(() => 0);
    const now = new Date().toISOString();
    const file = {
      id: randomUUID(),
      resource,
      key,
      format: '',
      filename,
      mimeType: 'application/pdf',
      size,
      sourceUrl: replaced[0]?.sourceUrl ?? '',
      importedAt: now,
    };
    const next = sanitizeSongSource({
      ...source,
      keys: source.keys.includes(key) ? source.keys : [...source.keys, key],
      files: [...source.files.filter((entry) => !replaced.includes(entry)), file],
    });
    db.prepare('UPDATE songs SET source = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now, id);
    emitChange({ type: 'song', id, actorId: request.user!.id, actorName: request.user!.name });
    emitChange({ type: 'key-requests' });
    scheduleAutoPublishForSong(id, request.user!.id);
    return reply.code(201).send({ song: songById(id), replaced: replaced.length });
  });

  /** Keys the band asked for: the presenter's SongSelect fetches them (it holds the CCLI sign-in). */
  app.get('/api/band/key-requests', { preHandler: requireAuth }, async () => ({ requests: openKeyRequests() }));

  app.post('/api/band/key-requests', { preHandler: requireRole(...bandRoles) }, async (request, reply) => {
    const body = (request.body ?? {}) as { songId?: unknown; key?: unknown };
    const song = typeof body.songId === 'string' ? songById(body.songId) : null;
    if (!song) return reply.code(404).send({ error: 'Song not found.' });
    const key = typeof body.key === 'string' ? normalizeKeyName(body.key).slice(0, 12) : '';
    if (!key) return reply.code(400).send({ error: 'Pick a key.' });
    const open = openKeyRequests();
    if (!open.some((entry) => entry.songId === song.id && entry.key === key)) {
      open.push({
        id: randomUUID(),
        songId: song.id,
        songTitle: song.title,
        key,
        requestedBy: request.user!.name,
        requestedAt: new Date().toISOString(),
      });
      settings.set('bandKeyRequests', JSON.stringify(open.slice(-100)));
      emitChange({ type: 'key-requests' });
    }
    return { requests: openKeyRequests() };
  });

  app.delete('/api/band/key-requests/:requestId', { preHandler: requireRole(...bandRoles) }, async (request) => {
    const { requestId } = request.params as { requestId: string };
    settings.set('bandKeyRequests', JSON.stringify(readKeyRequests().filter((entry) => entry.id !== requestId)));
    emitChange({ type: 'key-requests' });
    return { requests: openKeyRequests() };
  });
};
