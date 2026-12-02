import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { BiblePassage, BibleTranslation, BibleVerse } from '@anthem/shared';
import { BIBLE_BOOKS, parseReference } from '@anthem/shared';
import { db, settings, transaction } from '../db.js';
import { ApiBibleError, apiBibleKey, apiBiblePassage, apiBibleSearch, getApiBible, listApiBibles } from '../api-bible.js';
import { requireAuth, requireRole } from '../auth.js';
import { parseBibleFile } from '../bible-import.js';

function toTranslation(row: Record<string, unknown>): BibleTranslation {
  return {
    id: String(row.id),
    name: String(row.name),
    abbreviation: String(row.abbreviation),
    language: String(row.language),
    copyright: String(row.copyright ?? ''),
    sourceFilename: String(row.source_filename ?? ''),
    verseCount: Number(row.verse_count ?? 0),
    createdAt: String(row.created_at),
    provider: row.remote_id ? 'api.bible' : 'file',
  };
}

const remoteId = (row: Record<string, unknown>) => String(row.remote_id ?? '');

function sendApiBibleError(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, error: unknown) {
  if (error instanceof ApiBibleError) return reply.code(error.status).send({ error: error.message });
  throw error;
}

function toVerse(row: Record<string, unknown>): BibleVerse {
  return {
    bookId: String(row.book_id),
    bookName: String(row.book_name),
    testament: String(row.testament) === 'New' ? 'New' : 'Old',
    bookOrder: Number(row.book_order),
    chapter: Number(row.chapter),
    verse: Number(row.verse),
    text: String(row.text),
  };
}

function translationRow(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM bible_translations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
}

export const bibleRoutes: FastifyPluginAsync = async (app) => {
  // ---------- API.Bible ----------
  app.get('/api/bibles/apibible', { preHandler: requireRole('admin', 'editor') }, async () => {
    const key = apiBibleKey();
    return { configured: Boolean(key), fromEnvironment: Boolean(process.env.API_BIBLE_KEY), keyHint: key ? `…${key.slice(-4)}` : '' };
  });

  app.put('/api/bibles/apibible', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as { key?: unknown };
    const key = typeof body.key === 'string' ? body.key.trim().slice(0, 200) : '';
    if (key) {
      // Checked before saving, so a typo doesn't get stored.
      try {
        await listApiBibles('eng', key);
      } catch (error) {
        return sendApiBibleError(reply, error);
      }
    }
    settings.set('apiBibleKey', key);
    return { configured: Boolean(apiBibleKey()), keyHint: key ? `…${key.slice(-4)}` : '' };
  });

  app.get('/api/bibles/apibible/available', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const query = request.query as { language?: string };
    const language = typeof query.language === 'string' && /^[a-z]{3}$/.test(query.language) ? query.language : '';
    try {
      return { bibles: await listApiBibles(language) };
    } catch (error) {
      return sendApiBibleError(reply, error);
    }
  });

  app.post('/api/bibles/apibible/add', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as { bibleId?: unknown };
    const bibleId = typeof body.bibleId === 'string' ? body.bibleId.trim().slice(0, 80) : '';
    if (!/^[\w-]+$/.test(bibleId)) return reply.code(400).send({ error: 'Choose a Bible from the list.' });
    const existing = db.prepare('SELECT * FROM bible_translations WHERE remote_id = ?').get(bibleId) as Record<string, unknown> | undefined;
    if (existing) return { translation: toTranslation(existing) };
    let bible;
    try {
      bible = await getApiBible(bibleId);
    } catch (error) {
      return sendApiBibleError(reply, error);
    }
    const id = randomUUID();
    db.prepare(
      `INSERT INTO bible_translations (id, name, abbreviation, language, copyright, source_filename, verse_count, created_by, created_at, remote_id)
       VALUES (?, ?, ?, ?, ?, 'API.Bible', 0, ?, ?, ?)`,
    ).run(id, bible.name.slice(0, 200), (bible.abbreviation || bible.name).slice(0, 20), bible.language.slice(0, 60) || 'English', bible.copyright.slice(0, 2000), request.user!.id, new Date().toISOString(), bibleId);
    return reply.code(201).send({ translation: toTranslation(translationRow(id)!) });
  });

  app.get('/api/bibles', { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare('SELECT * FROM bible_translations ORDER BY name COLLATE NOCASE, abbreviation COLLATE NOCASE')
      .all() as Record<string, unknown>[];
    return { translations: rows.map(toTranslation) };
  });

  app.get('/api/bibles/:id', { preHandler: requireAuth }, async (request, reply) => {
    const row = translationRow((request.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'Bible translation not found.' });
    return { translation: toTranslation(row) };
  });

  app.delete('/api/bibles/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = translationRow(id);
    if (!row) return reply.code(404).send({ error: 'Bible translation not found.' });
    db.prepare('DELETE FROM bible_translations WHERE id = ?').run(id);
    return { ok: true };
  });

  app.post('/api/bibles/import', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a Bible JSON or XML file.' });

    const buffer = await data.toBuffer();
    if (buffer.length > 64 * 1024 * 1024) {
      return reply.code(413).send({ error: 'Bible files are limited to 64 MB.' });
    }

    let parsed;
    try {
      parsed = parseBibleFile(data.filename ?? '', buffer);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not parse this Bible file.' });
    }

    const existing = db
      .prepare(
        'SELECT * FROM bible_translations WHERE abbreviation = ? AND language = ? ORDER BY created_at DESC LIMIT 1',
      )
      .get(parsed.abbreviation, parsed.language) as Record<string, unknown> | undefined;

    const id = existing ? String(existing.id) : randomUUID();
    const now = new Date().toISOString();
    const bookCount = new Set(parsed.verses.map((verse) => verse.bookId)).size;
    const chapterCount = new Set(parsed.verses.map((verse) => `${verse.bookId}:${verse.chapter}`)).size;

    transaction(() => {
      if (existing) {
        db.prepare('DELETE FROM bible_verses WHERE translation_id = ?').run(id);
        db.prepare(
          `UPDATE bible_translations SET name = ?, abbreviation = ?, language = ?, copyright = ?,
           source_filename = ?, verse_count = ?, created_by = ?, created_at = ? WHERE id = ?`,
        ).run(
          parsed.name,
          parsed.abbreviation,
          parsed.language,
          parsed.copyright,
          data.filename ?? '',
          parsed.verses.length,
          request.user!.id,
          now,
          id,
        );
      } else {
        db.prepare(
          `INSERT INTO bible_translations
           (id, name, abbreviation, language, copyright, source_filename, verse_count, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          parsed.name,
          parsed.abbreviation,
          parsed.language,
          parsed.copyright,
          data.filename ?? '',
          parsed.verses.length,
          request.user!.id,
          now,
        );
      }

      const insert = db.prepare(
        `INSERT INTO bible_verses
         (translation_id, book_id, book_name, testament, book_order, chapter, verse, text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const verse of parsed.verses) {
        insert.run(
          id,
          verse.bookId,
          verse.bookName,
          verse.testament,
          verse.bookOrder,
          verse.chapter,
          verse.verse,
          verse.text,
        );
      }
    });

    const row = translationRow(id)!;
    return reply.code(existing ? 200 : 201).send({
      translation: toTranslation(row),
      books: bookCount,
      chapters: chapterCount,
      verses: parsed.verses.length,
      warnings: parsed.warnings,
      replaced: Boolean(existing),
    });
  });

  app.get('/api/bibles/:id/passage', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = translationRow(id);
    if (!row) return reply.code(404).send({ error: 'Bible translation not found.' });

    const query = request.query as { reference?: string };
    const reference = typeof query.reference === 'string' ? query.reference.trim() : '';
    const parsed = parseReference(reference);
    if (!parsed) {
      return reply.code(400).send({
        error: 'Use a reference like “John 3:16”, “John 3:16-18”, or “Psalm 23”.',
      });
    }

    if (remoteId(row)) {
      try {
        const verses = await apiBiblePassage(remoteId(row), parsed);
        if (verses.length === 0) return reply.code(404).send({ error: `No verses found for ${parsed.reference} in this translation.` });
        const passage: BiblePassage = { translation: toTranslation(row), reference: parsed.reference, verses, text: verses.map((verse) => verse.text).join('\n') };
        return { passage };
      } catch (error) {
        return sendApiBibleError(reply, error);
      }
    }

    let rows: Record<string, unknown>[];
    if (parsed.startVerse === undefined) {
      rows = db
        .prepare(
          `SELECT * FROM bible_verses WHERE translation_id = ? AND book_id = ? AND chapter = ?
           ORDER BY verse ASC LIMIT 300`,
        )
        .all(id, parsed.book.id, parsed.chapter) as Record<string, unknown>[];
    } else {
      rows = db
        .prepare(
          `SELECT * FROM bible_verses WHERE translation_id = ? AND book_id = ? AND chapter = ?
           AND verse BETWEEN ? AND ? ORDER BY verse ASC`,
        )
        .all(id, parsed.book.id, parsed.chapter, parsed.startVerse, parsed.endVerse ?? parsed.startVerse) as Record<
          string,
          unknown
        >[];
    }

    if (rows.length === 0) {
      return reply.code(404).send({ error: `No verses found for ${parsed.reference} in this translation.` });
    }

    const verses = rows.map(toVerse);
    const passage: BiblePassage = {
      translation: toTranslation(row),
      reference: parsed.reference,
      verses,
      text: verses.map((verse) => verse.text).join('\n'),
    };
    return { passage };
  });

  app.get('/api/bibles/:id/search', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = translationRow(id);
    if (!row) return reply.code(404).send({ error: 'Bible translation not found.' });

    const query = request.query as { q?: string; limit?: string };
    const text = typeof query.q === 'string' ? query.q.trim() : '';
    if (text.length < 2) return reply.code(400).send({ error: 'Search for at least two characters.' });
    const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50) || 50));
    if (remoteId(row)) {
      try {
        return { query: text, translation: toTranslation(row), verses: await apiBibleSearch(remoteId(row), text, Math.min(limit, 100)) };
      } catch (error) {
        return sendApiBibleError(reply, error);
      }
    }

    const rows = db
      .prepare(
        `SELECT * FROM bible_verses
         WHERE translation_id = ? AND instr(lower(text), lower(?)) > 0
         ORDER BY book_order ASC, chapter ASC, verse ASC LIMIT ?`,
      )
      .all(id, text, limit) as Record<string, unknown>[];

    return {
      query: text,
      translation: toTranslation(row),
      verses: rows.map(toVerse),
    };
  });

  app.get('/api/bibles/:id/books', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = translationRow(id);
    if (!row) return reply.code(404).send({ error: 'Bible translation not found.' });
    if (remoteId(row)) {
      // The standard 66 books (chapter counts aren't known without asking API.Bible per book).
      return { books: BIBLE_BOOKS.map((book) => ({ id: book.id, name: book.name, testament: book.testament, order: book.order, chapters: 0 })) };
    }
    const rows = db
      .prepare(
        `SELECT book_id, book_name, testament, book_order, MAX(chapter) AS chapters
         FROM bible_verses WHERE translation_id = ?
         GROUP BY book_id, book_name, testament, book_order
         ORDER BY book_order ASC`,
      )
      .all(id) as Record<string, unknown>[];
    return {
      books: rows.map((row) => ({
        id: String(row.book_id),
        name: String(row.book_name),
        testament: String(row.testament),
        order: Number(row.book_order),
        chapters: Number(row.chapters),
      })),
    };
  });
};
