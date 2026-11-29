import os from 'node:os';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../config.js';
import { db } from '../db.js';
import { requireRole } from '../auth.js';

function count(table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return Number(row.count ?? 0);
}

export const diagnosticsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/admin/audit', { preHandler: requireRole('admin') }, async (request) => {
    const query = request.query as { limit?: string };
    const limit = Math.min(500, Math.max(1, Number(query.limit) || 200));
    const rows = db
      .prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return {
      entries: rows.map((row) => ({
        id: String(row.id),
        userId: row.user_id ? String(row.user_id) : null,
        userName: String(row.user_name ?? ''),
        method: String(row.method ?? ''),
        path: String(row.path ?? ''),
        status: Number(row.status ?? 0),
        createdAt: String(row.created_at ?? ''),
      })),
    };
  });

  app.delete('/api/admin/audit', { preHandler: requireRole('admin') }, async () => {
    db.prepare('DELETE FROM audit_log').run();
    return { ok: true };
  });

  app.get('/api/admin/diagnostics', { preHandler: requireRole('admin') }, async () => ({
    generatedAt: new Date().toISOString(),
    app: {
      name: 'Anthem',
      version: '0.3.0',
    },
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeSeconds: Math.round(process.uptime()),
      memory: process.memoryUsage(),
      hostname: os.hostname(),
      cpus: os.cpus().length,
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
    },
    data: {
      dataDir: config.dataDir,
      mediaDir: config.mediaDir,
      userVersion: Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version ?? 0),
      counts: {
        users: count('users'),
        services: count('services'),
        songs: count('songs'),
        media: count('media'),
        snapshots: count('snapshots'),
        comments: count('comments'),
        songUsage: count('song_usage'),
      },
      mediaBytes: Number(
        (db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM media').get() as { bytes: number }).bytes ?? 0,
      ),
    },
  }));
};
