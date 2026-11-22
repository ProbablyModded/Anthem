import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../config.js';
import { db } from '../db.js';
import { requireRole } from '../auth.js';
import { toCustomFont } from '../mappers.js';

const FONT_TYPES: Record<string, string> = {
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export const fontRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/fonts', async () => {
    const rows = db.prepare('SELECT * FROM fonts ORDER BY name COLLATE NOCASE ASC').all() as Record<string, unknown>[];
    return { fonts: rows.map(toCustomFont) };
  });

  app.post('/api/fonts', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose a font file to upload.' });
    const ext = extname(data.filename ?? '').toLowerCase();
    if (!FONT_TYPES[ext]) {
      await data.file.resume();
      return reply.code(415).send({ error: 'Upload a .ttf, .otf, .woff, or .woff2 font.' });
    }

    await mkdir(config.fontsDir, { recursive: true });
    const id = randomUUID();
    const filename = `${id}${ext}`;
    const temp = join(config.tmpDir, `${id}-font${ext}`);
    const final = join(config.fontsDir, filename);
    await pipeline(data.file, createWriteStream(temp));
    if (data.file.truncated) {
      await rm(temp, { force: true });
      return reply.code(413).send({ error: 'That font is too large.' });
    }
    await rename(temp, final);

    const name = basename(data.filename ?? 'Custom font', ext).slice(0, 80) || 'Custom font';
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO fonts (id, name, filename, mime_type, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, name, filename, FONT_TYPES[ext], request.user!.id, now);
    const row = db.prepare('SELECT * FROM fonts WHERE id = ?').get(id) as Record<string, unknown>;
    return reply.code(201).send({ font: toCustomFont(row) });
  });

  app.delete('/api/fonts/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM fonts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Font not found.' });
    const font = toCustomFont(row);
    db.prepare('DELETE FROM fonts WHERE id = ?').run(id);
    await rm(join(config.fontsDir, font.filename), { force: true });
    return { ok: true };
  });

  app.get('/api/fonts/:id/file', async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM fonts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Font not found.' });
    const font = toCustomFont(row);
    const path = join(config.fontsDir, font.filename);
    if (!existsSync(path)) return reply.code(404).send({ error: 'Font file is missing.' });
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    reply.type(font.mimeType);
    return reply.send(createReadStream(path));
  });
};
