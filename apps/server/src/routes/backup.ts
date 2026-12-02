import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import AdmZip from 'adm-zip';
import { ZipArchive } from 'archiver';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../config.js';
import { db } from '../db.js';
import { requireRole } from '../auth.js';

export const backupRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/admin/backup', { preHandler: requireRole('admin') }, async (request, reply) => {
    const snapshot = join(config.tmpDir, `anthem-backup-${randomUUID()}.db`);
    db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);

    const date = new Date().toISOString().slice(0, 10);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('warning', (error: Error) => request.log.warn(error));
    archive.on('error', (error: Error) => request.log.error(error));
    archive.file(snapshot, { name: 'anthem.db' });
    archive.directory(config.mediaDir, 'media');
    // Always a media/ entry, so a backup taken before any upload restores too.
    archive.append('', { name: 'media/.keep' });
    // Custom fonts and SongSelect files (PDFs, chord charts) are referenced by the database too.
    if (existsSync(config.fontsDir)) archive.directory(config.fontsDir, 'fonts');
    const songFiles = join(config.dataDir, 'song-files');
    if (existsSync(songFiles)) archive.directory(songFiles, 'song-files');
    void archive.finalize();

    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="anthem-backup-${date}.zip"`);
    reply.raw.once('close', () => {
      void rm(snapshot, { force: true });
    });
    return reply.send(archive);
  });

  app.post('/api/admin/restore', { preHandler: requireRole('admin') }, async (request, reply) => {
    const marker = join(config.dataDir, 'restore-pending.json');
    if (existsSync(marker)) {
      return reply.code(409).send({ error: 'A restore is already waiting. Restart the server before uploading another one.' });
    }
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'Choose an Anthem backup .zip file.' });
    const buffer = await data.toBuffer();
    if (buffer.length > 1024 * 1024 * 1024) {
      return reply.code(413).send({ error: 'Backups for restore are limited to 1 GB here.' });
    }

    let zip: AdmZip;
    try {
      zip = new AdmZip(buffer);
    } catch {
      return reply.code(400).send({ error: 'That file is not a valid zip archive.' });
    }
    const entries = zip.getEntries();
    if (entries.length === 0 || entries.length > 20000) {
      return reply.code(400).send({ error: 'That zip does not look like an Anthem backup.' });
    }
    let hasDb = false;
    for (const entry of entries) {
      const name = entry.entryName.replace(/\\/g, '/');
      if (name.includes('..') || name.startsWith('/')) {
        return reply.code(400).send({ error: 'The backup contains an unsafe path.' });
      }
      if (name === 'anthem.db') hasDb = true;
    }
    // Older backups of a server with no uploads have no media/ folder; an empty one is made below.
    if (!hasDb) {
      return reply.code(400).send({ error: 'The backup must contain anthem.db.' });
    }

    const staging = join(config.dataDir, 'restore', randomUUID());
    mkdirSync(staging, { recursive: true });
    try {
      zip.extractAllTo(staging, true);
      const stagedDb = join(staging, 'anthem.db');
      if (!existsSync(stagedDb)) throw new Error('The backup database was not extracted.');
      mkdirSync(join(staging, 'media'), { recursive: true });
      const check = new DatabaseSync(stagedDb, { readOnly: true });
      try {
        const integrity = check.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
        if (integrity.integrity_check !== 'ok') throw new Error('The backup database is damaged.');
        const users = check.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
        if (!users) throw new Error('The backup database is not an Anthem database.');
      } finally {
        check.close();
      }
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      return reply.code(400).send({
        error: error instanceof Error ? error.message : 'The backup could not be read.',
      });
    }

    await writeFile(
      marker,
      JSON.stringify({ stagingDir: staging, uploadedAt: new Date().toISOString(), originalName: data.filename ?? '' }),
    );
    return reply.code(201).send({
      ok: true,
      restartRequired: true,
      message: 'Backup uploaded. Restart the Anthem server to apply it. Current data is untouched until then.',
    });
  });
};
