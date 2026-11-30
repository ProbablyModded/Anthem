import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { FastifyPluginAsync } from 'fastify';
import type { Role } from '@anthem/shared';
import { config } from '../config.js';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';

const roles: Role[] = ['admin', 'editor', 'viewer', 'musician'];

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function parseEvents(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((event): event is string => typeof event === 'string').map((event) => event.slice(0, 80)).slice(0, 30);
}

export const adminRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/admin/monitoring', { preHandler: requireRole('admin') }, async () => {
    const counts = {
      services: Number((db.prepare('SELECT COUNT(*) AS count FROM services').get() as { count: number }).count),
      songs: Number((db.prepare('SELECT COUNT(*) AS count FROM songs').get() as { count: number }).count),
      media: Number((db.prepare('SELECT COUNT(*) AS count FROM media').get() as { count: number }).count),
      users: Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count),
      snapshots: Number((db.prepare('SELECT COUNT(*) AS count FROM snapshots').get() as { count: number }).count),
      fonts: Number((db.prepare('SELECT COUNT(*) AS count FROM fonts').get() as { count: number }).count),
    };
    const mediaBytes = Number(
      (db.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM media').get() as { total: number }).total,
    );
    const memory = process.memoryUsage();
    const recent = db
      .prepare('SELECT user_name, method, path, status, created_at FROM audit_log ORDER BY created_at DESC LIMIT 12')
      .all() as Array<Record<string, unknown>>;
    return {
      version: '0.3.0',
      uptimeSeconds: Math.round(process.uptime()),
      memory: {
        rss: memory.rss,
        heapUsed: memory.heapUsed,
        heapTotal: memory.heapTotal,
        external: memory.external,
      },
      storage: {
        databaseBytes: fileSize(config.dbPath),
        mediaBytes,
        dataDir: config.dataDir,
      },
      counts,
      recentAudit: recent.map((row) => ({
        userName: String(row.user_name ?? ''),
        method: String(row.method ?? ''),
        path: String(row.path ?? ''),
        status: Number(row.status ?? 0),
        createdAt: String(row.created_at ?? ''),
      })),
    };
  });

  app.get('/api/admin/api-tokens', { preHandler: requireRole('admin') }, async () => {
    const rows = db
      .prepare('SELECT id, name, role, created_by, created_at, last_used_at FROM api_tokens ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return {
      tokens: rows.map((row) => ({
        id: String(row.id),
        name: String(row.name ?? ''),
        role: String(row.role ?? 'viewer'),
        createdAt: String(row.created_at ?? ''),
        lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
      })),
    };
  });

  app.post('/api/admin/api-tokens', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; role?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const role = roles.includes(body.role as Role) ? (body.role as Role) : 'viewer';
    if (!name) return reply.code(400).send({ error: 'Give the token a name.' });
    const token = `anthem_${randomBytes(24).toString('hex')}`;
    const id = randomUUID();
    db.prepare(
      'INSERT INTO api_tokens (id, name, token_hash, role, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, name, hashToken(token), role, request.user!.id, new Date().toISOString());
    return reply.code(201).send({ id, name, role, token });
  });

  app.delete('/api/admin/api-tokens/:id', { preHandler: requireRole('admin') }, async (request) => {
    db.prepare('DELETE FROM api_tokens WHERE id = ?').run((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/admin/webhooks', { preHandler: requireRole('admin') }, async () => {
    const rows = db.prepare('SELECT * FROM webhooks ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    return {
      webhooks: rows.map((row) => {
        let events: string[] = [];
        try {
          const parsed = JSON.parse(String(row.events ?? '[]'));
          if (Array.isArray(parsed)) events = parsed.filter((event): event is string => typeof event === 'string');
        } catch {
          events = [];
        }
        return {
          id: String(row.id),
          name: String(row.name ?? ''),
          url: String(row.url ?? ''),
          events,
          enabled: Number(row.enabled ?? 1) === 1,
          createdAt: String(row.created_at ?? ''),
        };
      }),
    };
  });

  app.post('/api/admin/webhooks', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as {
      name?: unknown;
      url?: unknown;
      secret?: unknown;
      events?: unknown;
      enabled?: unknown;
    };
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'Enter a valid http(s) webhook URL.' });
    const id = randomUUID();
    const events = parseEvents(body.events);
    const secret = typeof body.secret === 'string' ? body.secret.trim().slice(0, 200) : '';
    db.prepare(
      'INSERT INTO webhooks (id, name, url, secret, events, enabled, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '',
      url.slice(0, 500),
      secret,
      JSON.stringify(events),
      body.enabled === false ? 0 : 1,
      request.user!.id,
      new Date().toISOString(),
    );
    return reply.code(201).send({ id });
  });

  app.patch('/api/admin/webhooks/:id', { preHandler: requireRole('admin') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Webhook not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const updates: string[] = [];
    const values: Array<string | number> = [];
    if (typeof body.url === 'string' && /^https?:\/\//i.test(body.url.trim())) {
      updates.push('url = ?');
      values.push(body.url.trim().slice(0, 500));
    }
    if (typeof body.name === 'string') {
      updates.push('name = ?');
      values.push(body.name.trim().slice(0, 80));
    }
    if (typeof body.secret === 'string') {
      updates.push('secret = ?');
      values.push(body.secret.trim().slice(0, 200));
    }
    if (Array.isArray(body.events)) {
      updates.push('events = ?');
      values.push(JSON.stringify(parseEvents(body.events)));
    }
    if (typeof body.enabled === 'boolean') {
      updates.push('enabled = ?');
      values.push(body.enabled ? 1 : 0);
    }
    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    values.push(id);
    db.prepare(`UPDATE webhooks SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return { ok: true };
  });

  app.post('/api/admin/webhooks/:id/test', { preHandler: requireRole('admin') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Webhook not found.' });
    const body = JSON.stringify({
      event: 'test',
      sentAt: new Date().toISOString(),
      data: { message: 'Anthem webhook test' },
    });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'Anthem-Webhook/0.1',
      'X-Anthem-Event': 'test',
    };
    if (row.secret) {
      headers['X-Anthem-Signature'] = `sha256=${createHmac('sha256', String(row.secret)).update(body).digest('hex')}`;
    }
    try {
      const response = await fetch(String(row.url), {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(8000),
      });
      return { ok: response.ok, status: response.status };
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'Webhook delivery failed.' });
    }
  });

  app.delete('/api/admin/webhooks/:id', { preHandler: requireRole('admin') }, async (request) => {
    db.prepare('DELETE FROM webhooks WHERE id = ?').run((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/notifications', { preHandler: requireAuth }, async (request) => {
    const rows = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(request.user!.id) as Array<Record<string, unknown>>;
    return {
      notifications: rows.map((row) => ({
        id: String(row.id),
        kind: String(row.kind ?? 'info'),
        body: String(row.body ?? ''),
        link: String(row.link ?? ''),
        read: Number(row.read ?? 0) === 1,
        createdAt: String(row.created_at ?? ''),
      })),
    };
  });

  app.post('/api/notifications/read', { preHandler: requireAuth }, async (request) => {
    const body = (request.body ?? {}) as { ids?: unknown; all?: unknown };
    if (body.all === true) {
      db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(request.user!.id);
    } else if (Array.isArray(body.ids)) {
      const ids = body.ids.filter((id): id is string => typeof id === 'string');
      const statement = db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?');
      for (const id of ids) statement.run(id, request.user!.id);
    }
    return { ok: true };
  });
};
