import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import type { FastifyPluginAsync } from 'fastify';
import type { Song, SongChordChart, SongSection, SongSourceFile } from '@anthem/shared';
import { parseSongFile, searchSongs, hasSongFile, normalizeSongArrangements, paginateLyrics, refreshSongSlides, chordChartText, safePathSegment, sanitizeChordChart, sanitizeSongSource, sanitizeCcliMeta, mergeCcliMeta, parseCcliCopyright } from '@anthem/shared';
import { rememberCcliLicenseNumber } from '../ccli.js';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { toServiceItem, toSong } from '../mappers.js';
import { parseProPresenterFile } from '../propresenter-import.js';
import { emitWebhook } from '../webhooks.js';

function parseSections(value: unknown): SongSection[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((section) => section && typeof section === 'object')
    .slice(0, 80)
    .map((section) => {
      const raw = section as Record<string, unknown>;
      return {
        id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
        label: typeof raw.label === 'string' ? raw.label.slice(0, 120) : '',
        text: typeof raw.text === 'string' ? raw.text.slice(0, 20000) : '',
        chords: typeof raw.chords === 'string' ? raw.chords.slice(0, 20000) : '',
      };
    });
}

function parseArrangement(value: unknown, sections: SongSection[]): string[] {
  if (!Array.isArray(value)) return sections.map((section) => section.id);
  const known = new Set(sections.map((section) => section.id));
  return value.filter((id): id is string => typeof id === 'string' && known.has(id)).slice(0, 200);
}

/**
 * Lyrics edits flow into every service that uses the song (like ProPresenter):
 * each item's slides keep their design and order, with the new words.
 */
function refreshServiceItemsForSong(song: Song): number {
  const rows = db
    .prepare("SELECT * FROM service_items WHERE type = 'song' AND (source_id = ? OR meta LIKE ?)")
    .all(song.id, `%${song.id}%`) as Record<string, unknown>[];
  const now = new Date().toISOString();
  let updated = 0;
  for (const row of rows) {
    const item = toServiceItem(row);
    if (item.sourceId !== song.id && item.meta?.songId !== song.id) continue;
    const maxLines = typeof item.meta?.maxLines === 'number' ? item.meta.maxLines : 4;
    const slides = refreshSongSlides(item.slides, song, (text) => paginateLyrics(text, Math.min(8, Math.max(1, maxLines)), 62));
    const meta = { ...item.meta, songGroups: song.sections.map((section) => ({ id: section.id, label: section.label })) };
    db.prepare('UPDATE service_items SET slides = ?, meta = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(slides),
      JSON.stringify(meta),
      now,
      item.id,
    );
    db.prepare('UPDATE services SET updated_at = ? WHERE id = ?').run(now, item.serviceId);
    updated += 1;
  }
  return updated;
}

export const songRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/songs', { preHandler: requireAuth }, async (request) => {
    const query = request.query as { q?: string; ccli?: string };
    if (typeof query.ccli === 'string' && query.ccli.trim()) {
      // Exact CCLI number (the SongSelect importer finds a song it imported before).
      const rows = db.prepare('SELECT * FROM songs WHERE ccli = ? ORDER BY created_at').all(query.ccli.trim().slice(0, 50)) as Record<string, unknown>[];
      return { songs: rows.map(toSong) };
    }
    const search = typeof query.q === 'string' ? query.q.trim().slice(0, 200) : '';
    if (!search) {
      const rows = db.prepare('SELECT * FROM songs ORDER BY title COLLATE NOCASE LIMIT 2000').all() as Record<string, unknown>[];
      return { songs: rows.map(toSong) };
    }
    // Title, author, CCLI number and lyrics, ranked (see packages/shared/src/songSearch.ts).
    const all = (db.prepare('SELECT * FROM songs').all() as Record<string, unknown>[]).map(toSong);
    const results = searchSongs(all, search).slice(0, 500);
    return {
      songs: results.map((entry) => entry.song),
      matches: Object.fromEntries(results.map((entry) => [entry.song.id, entry.match])),
    };
  });

  app.post('/api/songs/import/propresenter', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a ProPresenter .pro or .pro6 file.' });
    const buffer = await data.toBuffer();
    if (buffer.length > 64 * 1024 * 1024) {
      return reply.code(413).send({ error: 'ProPresenter files are limited to 64 MB here.' });
    }

    let parsed;
    try {
      parsed = parseProPresenterFile(data.filename ?? 'import.pro', buffer);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not parse the ProPresenter file.' });
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO songs (id, title, author, ccli, copyright, song_key, tempo, sections, arrangement, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '', '', ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.title.slice(0, 300),
      parsed.author.slice(0, 300),
      parsed.ccli.slice(0, 50),
      parsed.copyright.slice(0, 500),
      JSON.stringify(parsed.sections),
      JSON.stringify(parsed.arrangement),
      now,
      now,
    );
    const proMeta = parsed.ccli || parsed.copyright
      ? sanitizeCcliMeta({
          songNumber: parsed.ccli,
          title: parsed.title,
          artist: parsed.artist,
          writers: parsed.author.split(/\s*[,|]\s*/),
          ...parseCcliCopyright(parsed.copyright),
          importedFrom: 'propresenter',
          importedAt: now,
        })
      : null;
    if (proMeta) db.prepare('UPDATE songs SET ccli_meta = ? WHERE id = ?').run(JSON.stringify(proMeta), id);

    const song = toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>);
    return reply.code(201).send({ song, warnings: parsed.warnings });
  });

  /**
   * Imports a song file a licensed user downloaded themselves: SongSelect .usr or lyrics .txt,
   * ChordPro, or chord-over-lyrics text (see packages/shared/src/songFiles.ts). A song already in
   * the library with the same CCLI number is filled in (chords, key, tempo, author, copyright)
   * instead of duplicated; nothing already there is overwritten.
   */
  app.post('/api/songs/import/file', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a song file.' });
    const buffer = await data.toBuffer();
    if (buffer.length > 2 * 1024 * 1024) return reply.code(413).send({ error: 'Song files are limited to 2 MB.' });
    const text =
      buffer[0] === 0xff && buffer[1] === 0xfe
        ? buffer.subarray(2).toString('utf16le')
        : buffer[0] === 0xfe && buffer[1] === 0xff
          ? Buffer.from(buffer.subarray(2)).swap16().toString('utf16le')
          : buffer.toString('utf8');
    let parsed;
    try {
      parsed = parseSongFile(data.filename ?? 'song.txt', text);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not read that song file.' });
    }
    const now = new Date().toISOString();
    if (parsed.licenseNumber) rememberCcliLicenseNumber(parsed.licenseNumber);
    const existingRow = parsed.ccli
      ? (db.prepare('SELECT * FROM songs WHERE ccli = ? ORDER BY created_at LIMIT 1').get(parsed.ccli) as Record<string, unknown> | undefined)
      : undefined;
    if (existingRow) {
      const existing = toSong(existingRow);
      const label = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
      const incoming = new Map(parsed.sections.map((section) => [label(section.label), section]));
      let chordsAdded = 0;
      const sections = existing.sections.map((section) => {
        const match = incoming.get(label(section.label));
        if (!match?.chords || (section.chords ?? '').trim()) return section;
        chordsAdded += 1;
        return { ...section, chords: match.chords };
      });
      const filled: string[] = [];
      const updates: Record<string, string> = {};
      if (!existing.songKey && parsed.songKey) { updates.song_key = parsed.songKey.slice(0, 20); filled.push('key'); }
      if (!existing.tempo && parsed.tempo) { updates.tempo = parsed.tempo.slice(0, 20); filled.push('tempo'); }
      if (!existing.author && parsed.author) { updates.author = parsed.author.slice(0, 300); filled.push('author'); }
      if (!existing.copyright && parsed.copyright) { updates.copyright = parsed.copyright.slice(0, 500); filled.push('copyright'); }
      if (chordsAdded) filled.push(`chords for ${chordsAdded} section${chordsAdded === 1 ? '' : 's'}`);
      const mergedMeta = mergeCcliMeta(existing.ccliMeta, parsed.ccliMeta ?? null);
      if (JSON.stringify(mergedMeta) !== JSON.stringify(existing.ccliMeta ?? null)) {
        updates.ccli_meta = JSON.stringify(mergedMeta ?? {});
        filled.push('CCLI details');
      }
      if (filled.length) {
        const columns = Object.keys(updates);
        db.prepare(`UPDATE songs SET ${[...columns.map((column) => `${column} = ?`), 'sections = ?', 'updated_at = ?'].join(', ')} WHERE id = ?`).run(
          ...columns.map((column) => updates[column]!),
          JSON.stringify(sections),
          now,
          existing.id,
        );
      }
      const song = toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(existing.id) as Record<string, unknown>);
      return { song, updated: true, filled, format: parsed.format, warnings: parsed.warnings };
    }
    const sections = parseSections(parsed.sections);
    const id = randomUUID();
    db.prepare(
      `INSERT INTO songs (id, title, author, ccli, copyright, song_key, tempo, sections, arrangement, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.title,
      parsed.author.slice(0, 300),
      parsed.ccli.slice(0, 50),
      parsed.copyright.slice(0, 500),
      parsed.songKey.slice(0, 20),
      parsed.tempo.slice(0, 20),
      JSON.stringify(sections),
      JSON.stringify(sections.map((section) => section.id)),
      now,
      now,
    );
    if (parsed.ccliMeta) db.prepare('UPDATE songs SET ccli_meta = ? WHERE id = ?').run(JSON.stringify(parsed.ccliMeta), id);
    const song = toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>);
    return reply.code(201).send({ song, updated: false, filled: [], format: parsed.format, warnings: parsed.warnings });
  });

  app.get('/api/songs/:id', { preHandler: requireAuth }, async (request, reply) => {
    const row = db.prepare('SELECT * FROM songs WHERE id = ?').get((request.params as { id: string }).id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Song not found.' });
    return { song: toSong(row) };
  });

  app.post('/api/songs', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) return reply.code(400).send({ error: 'A song title is required.' });

    const id = randomUUID();
    const now = new Date().toISOString();
    const sections = parseSections(body.sections);
    const arrangement = parseArrangement(body.arrangement, sections);
    db.prepare(
      `INSERT INTO songs (id, title, author, ccli, copyright, song_key, tempo, sections, arrangement, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      title.slice(0, 300),
      typeof body.author === 'string' ? body.author.slice(0, 300) : '',
      typeof body.ccli === 'string' ? body.ccli.slice(0, 50) : '',
      typeof body.copyright === 'string' ? body.copyright.slice(0, 500) : '',
      typeof body.songKey === 'string' ? body.songKey.slice(0, 20) : '',
      typeof body.tempo === 'string' ? body.tempo.slice(0, 20) : '',
      JSON.stringify(sections),
      JSON.stringify(arrangement),
      now,
      now,
    );
    const ccliMeta = sanitizeCcliMeta(body.ccliMeta);
    if (ccliMeta) {
      db.prepare('UPDATE songs SET ccli_meta = ? WHERE id = ?').run(JSON.stringify(ccliMeta), id);
      if (typeof body.ccli !== 'string' || !body.ccli) db.prepare('UPDATE songs SET ccli = ? WHERE id = ?').run(ccliMeta.songNumber, id);
    }
    const source = sanitizeSongSource(body.source);
    if (source) {
      // Files (and the chord charts that come with them) are only added through the files endpoint.
      db.prepare('UPDATE songs SET source = ? WHERE id = ?').run(JSON.stringify({ ...source, files: [], chordCharts: [] }), id);
    }
    if (body.arrangements !== undefined) {
      const arrangements = normalizeSongArrangements(body.arrangements, sections);
      const active = arrangements.find((entry) => entry.id === body.activeArrangementId) ?? arrangements[0];
      db.prepare('UPDATE songs SET arrangements = ?, active_arrangement = ?, arrangement = ? WHERE id = ?').run(
        JSON.stringify(arrangements),
        active?.id ?? '',
        JSON.stringify(active?.order ?? arrangement),
        id,
      );
    }

    const song = toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>);
    emitWebhook('song.created', { songId: song.id, title: song.title, author: song.author });
    return reply.code(201).send({ song });
  });

  app.patch('/api/songs/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return reply.code(404).send({ error: 'Song not found.' });
    const existingSong = toSong(existing);
    const body = (request.body ?? {}) as Record<string, unknown>;
    let sections = existingSong.sections;

    const updates: string[] = [];
    const values: (string | number)[] = [];
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      values.push(body.title.trim().slice(0, 300));
    }
    if (typeof body.author === 'string') {
      updates.push('author = ?');
      values.push(body.author.slice(0, 300));
    }
    if (typeof body.ccli === 'string') {
      updates.push('ccli = ?');
      values.push(body.ccli.slice(0, 50));
    }
    if (typeof body.copyright === 'string') {
      updates.push('copyright = ?');
      values.push(body.copyright.slice(0, 500));
    }
    if (typeof body.songKey === 'string') {
      updates.push('song_key = ?');
      values.push(body.songKey.slice(0, 20));
    }
    if (typeof body.tempo === 'string') {
      updates.push('tempo = ?');
      values.push(body.tempo.slice(0, 20));
    }
    if (body.sections !== undefined) {
      sections = parseSections(body.sections);
      updates.push('sections = ?');
      values.push(JSON.stringify(sections));
    }
    if (body.arrangements !== undefined) {
      // Named arrangements; the active one is mirrored into \rrangement\ for slide generation.
      const arrangements = normalizeSongArrangements(body.arrangements, sections);
      const activeId = typeof body.activeArrangementId === 'string' ? body.activeArrangementId : arrangements[0]?.id ?? '';
      const active = arrangements.find((entry) => entry.id === activeId) ?? arrangements[0];
      updates.push('arrangements = ?', 'active_arrangement = ?');
      values.push(JSON.stringify(arrangements), active?.id ?? '');
      if (active && body.arrangement === undefined) body.arrangement = active.order;
    }
    if (body.arrangement !== undefined || body.sections !== undefined) {
      const arrangement =
        body.arrangement !== undefined
          ? parseArrangement(body.arrangement, sections)
          : sections.map((section) => section.id);
      updates.push('arrangement = ?');
      values.push(JSON.stringify(arrangement));
    }
    if (body.source !== undefined) {
      // Page URLs, offered keys and attribution; the stored files and chord charts are kept (they come from the files endpoint).
      const source = sanitizeSongSource(body.source);
      updates.push('source = ?');
      values.push(JSON.stringify(source ? { ...source, files: existingSong.source?.files ?? [], chordCharts: existingSong.source?.chordCharts ?? [] } : {}));
    }
    if (body.ccliMeta !== undefined) {
      // CCLI's details: replaced as given, or with fillCcliMeta only what is missing is filled in (SongSelect re-imports).
      const incoming = sanitizeCcliMeta(body.ccliMeta);
      const meta = body.fillCcliMeta === true ? mergeCcliMeta(existingSong.ccliMeta, incoming) : incoming;
      updates.push('ccli_meta = ?');
      values.push(JSON.stringify(meta ?? {}));
    }
    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    updates.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);
    db.prepare(`UPDATE songs SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    const song = toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>);
    const updatedItems = body.sections !== undefined ? refreshServiceItemsForSong(song) : 0;
    emitWebhook('song.updated', { songId: song.id, title: song.title, author: song.author });
    return { song, updatedItems };
  });

  /**
   * Adds a file imported from SongSelect (lyrics, chord sheet or lead sheet) to a song. The file is
   * stored unmodified under song-files/{ccliId}/{resource}/{key}/ with its original name, and
   * listed in the song's source. A resource/key that is already stored is not replaced (resume).
   */
  app.post('/api/songs/:id/files', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Song not found.' });
    const song = toSong(row);
    const source = song.source;
    if (!source) return reply.code(400).send({ error: 'This song was not imported from SongSelect.' });
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Send a file.' });
    const field = (name: string) => {
      const value = (data.fields[name] as { value?: unknown } | undefined)?.value;
      return typeof value === 'string' ? value : '';
    };
    const resource = field('resource');
    if (resource !== 'lyrics' && resource !== 'chords' && resource !== 'lead') {
      await data.file.resume();
      return reply.code(400).send({ error: 'Unknown resource.' });
    }
    const key = resource === 'lyrics' ? '' : field('key').trim().slice(0, 12);
    if (resource !== 'lyrics' && !key) {
      await data.file.resume();
      return reply.code(400).send({ error: 'A key is required for chord and lead sheets.' });
    }
    if (hasSongFile(source, resource, key)) {
      await data.file.resume();
      return { song, skipped: true };
    }
    const filename = safePathSegment(data.filename ?? '', `${resource}.bin`);
    const folder = join(config.dataDir, 'song-files', safePathSegment(source.ccliId, 'unknown'), resource, resource === 'lyrics' ? '_' : safePathSegment(key, 'key'));
    await mkdir(folder, { recursive: true });
    const target = join(folder, filename);
    const temp = join(config.tmpDir, `${randomUUID()}-songfile`);
    await pipeline(data.file, createWriteStream(temp));
    if (data.file.truncated) {
      await rm(temp, { force: true });
      return reply.code(413).send({ error: 'That file is larger than the upload limit.' });
    }
    await rename(temp, target);
    const size = await stat(target).then((value) => value.size).catch(() => 0);
    const file: SongSourceFile = {
      id: randomUUID(),
      resource,
      key,
      format: '',
      filename,
      mimeType: (data.mimetype || 'application/octet-stream').slice(0, 120),
      size,
      sourceUrl: field('sourceUrl'),
      importedAt: new Date().toISOString(),
    };
    const next = sanitizeSongSource({ ...source, files: [...source.files, file] });
    db.prepare('UPDATE songs SET source = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), new Date().toISOString(), id);
    return reply.code(201).send({ song: toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>), file });
  });

  /**
   * Adds a chord chart read from SongSelect's chord sheet (chords over lyrics, in one key). It is
   * kept as data in source.chordCharts and written as plain text next to the chord sheet PDF:
   * song-files/{ccliId}/chords/{key}/chords-{key}.txt. A key that already has one is not replaced (resume).
   */
  app.post('/api/songs/:id/chord-charts', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Song not found.' });
    const song = toSong(row);
    const source = song.source;
    if (!source) return reply.code(400).send({ error: 'This song was not imported from SongSelect.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const chart = sanitizeChordChart({ ...body, ccliId: source.ccliId, attribution: source.attribution || song.copyright, fileId: '', readAt: new Date().toISOString() });
    if (!chart) return reply.code(400).send({ error: 'A chord chart needs a key and at least one section with chords or lyrics.' });
    if (hasSongFile(source, 'chords', chart.key, 'text')) return { song, skipped: true };
    const filename = safePathSegment(`chords-${chart.key}.txt`, 'chords.txt');
    const folder = join(config.dataDir, 'song-files', safePathSegment(source.ccliId, 'unknown'), 'chords', safePathSegment(chart.key, 'key'));
    await mkdir(folder, { recursive: true });
    const text = chordChartText(chart, song.title);
    const temp = join(config.tmpDir, `${randomUUID()}-chordchart`);
    await writeFile(temp, text, 'utf8');
    await rename(temp, join(folder, filename));
    const file: SongSourceFile = {
      id: randomUUID(),
      resource: 'chords',
      key: chart.key,
      format: 'text',
      filename,
      mimeType: 'text/plain; charset=utf-8',
      size: Buffer.byteLength(text, 'utf8'),
      sourceUrl: chart.sourceUrl,
      importedAt: chart.readAt,
    };
    const stored: SongChordChart = { ...chart, fileId: file.id };
    const next = sanitizeSongSource({ ...source, files: [...source.files, file], chordCharts: [...source.chordCharts.filter((entry) => entry.key !== chart.key), stored] });
    db.prepare('UPDATE songs SET source = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), new Date().toISOString(), id);
    return reply.code(201).send({ song: toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>), file, chart: stored });
  });

  /** Downloads a stored SongSelect file, as it was saved. */
  app.get('/api/songs/:id/files/:fileId', { preHandler: requireAuth }, async (request, reply) => {
    const { id, fileId } = request.params as { id: string; fileId: string };
    const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    const source = row ? toSong(row).source : null;
    const file = source?.files.find((entry) => entry.id === fileId);
    if (!source || !file) return reply.code(404).send({ error: 'File not found.' });
    const path = join(
      config.dataDir,
      'song-files',
      safePathSegment(source.ccliId, 'unknown'),
      file.resource,
      file.resource === 'lyrics' ? '_' : safePathSegment(file.key, 'key'),
      safePathSegment(file.filename, 'file'),
    );
    const exists = await stat(path).then(() => true).catch(() => false);
    if (!exists) return reply.code(404).send({ error: 'The stored file is missing.' });
    reply.header('Content-Type', file.mimeType || 'application/octet-stream');
    reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    return reply.send(createReadStream(path));
  });

  app.delete('/api/songs/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = db.prepare('DELETE FROM songs WHERE id = ?').run(id);
    if (Number(result.changes) === 0) return reply.code(404).send({ error: 'Song not found.' });
    return { ok: true };
  });
};
