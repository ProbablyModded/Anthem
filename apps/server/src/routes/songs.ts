import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { Song, SongSection } from '@anthem/shared';
import { normalizeSongArrangements, paginateLyrics, refreshSongSlides } from '@anthem/shared';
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
    const query = request.query as { q?: string };
    const search = typeof query.q === 'string' ? query.q.trim() : '';
    const rows = search
      ? (db
          .prepare(
            'SELECT * FROM songs WHERE title LIKE ? OR author LIKE ? ORDER BY title COLLATE NOCASE LIMIT 500',
          )
          .all(`%${search}%`, `%${search}%`) as Record<string, unknown>[])
      : (db.prepare('SELECT * FROM songs ORDER BY title COLLATE NOCASE LIMIT 500').all() as Record<string, unknown>[]);
    return { songs: rows.map(toSong) };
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

    const song = toSong(db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as Record<string, unknown>);
    return reply.code(201).send({ song, warnings: parsed.warnings });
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

  app.delete('/api/songs/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = db.prepare('DELETE FROM songs WHERE id = ?').run(id);
    if (Number(result.changes) === 0) return reply.code(404).send({ error: 'Song not found.' });
    return { ok: true };
  });
};
