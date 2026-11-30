import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { Role } from '@anthem/shared';
import { config } from '../config.js';
import { db } from '../db.js';
import { hashPassword } from '../password.js';
import { requireRole } from '../auth.js';
import { toUser } from '../mappers.js';

const roles: Role[] = ['admin', 'editor', 'viewer', 'musician'];

function isRole(value: unknown): value is Role {
  return typeof value === 'string' && roles.includes(value as Role);
}

export const userRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/users', { preHandler: requireRole('admin') }, async () => {
    const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as Record<string, unknown>[];
    return { users: rows.map(toUser) };
  });

  app.post('/api/users', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = isRole(body.role) ? body.role : 'editor';

    if (!email.includes('@')) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (!name) return reply.code(400).send({ error: 'Enter a name.' });
    if (password.length < 8) return reply.code(400).send({ error: 'Use at least 8 characters for the password.' });

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) return reply.code(409).send({ error: 'A user with that email already exists.' });

    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, email, name, hashPassword(password), role, now);

    return reply.code(201).send({ user: toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>) });
  });

  app.patch('/api/users/:id', { preHandler: requireRole('admin') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as Record<string, unknown>;
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'User not found.' });

    const updates: string[] = [];
    const values: (string | number)[] = [];
    if (typeof body.name === 'string' && body.name.trim()) {
      updates.push('name = ?');
      values.push(body.name.trim());
    }
    if (isRole(body.role)) {
      if (row.role === 'admin' && body.role !== 'admin') {
        const admins = Number(
          (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as { count: number }).count,
        );
        if (admins <= 1) return reply.code(400).send({ error: 'Keep at least one administrator.' });
      }
      updates.push('role = ?');
      values.push(body.role);
    }
    if (typeof body.password === 'string' && body.password.length >= 8) {
      updates.push('password_hash = ?');
      values.push(hashPassword(body.password));
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }

    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    values.push(id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return { user: toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>) };
  });

  app.post('/api/users/:id/reset-link', { preHandler: requireRole('admin') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT id, email FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return reply.code(404).send({ error: 'User not found.' });
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(id);
    db.prepare(
      'INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).run(createHash('sha256').update(token).digest('hex'), id, expiresAt, new Date().toISOString());
    const base = config.publicUrl.replace(/\/+$/, '');
    return {
      url: `${base}/reset/${token}`,
      expiresAt,
      email: String(row.email ?? ''),
    };
  });

  app.delete('/api/users/:id', { preHandler: requireRole('admin') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (request.user!.id === id) return reply.code(400).send({ error: 'You cannot delete your own account.' });
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'User not found.' });
    if (row.role === 'admin') {
      const admins = Number(
        (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as { count: number }).count,
      );
      if (admins <= 1) return reply.code(400).send({ error: 'Keep at least one administrator.' });
    }
    // Preserve services and published snapshots if the person who created them
    // leaves the team. The current administrator becomes the owner of record.
    db.prepare('UPDATE services SET created_by = ? WHERE created_by = ?').run(request.user!.id, id);
    db.prepare('UPDATE snapshots SET created_by = ? WHERE created_by = ?').run(request.user!.id, id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return { ok: true };
  });
};
