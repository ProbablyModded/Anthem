import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role, User } from '@anthem/shared';
import { config } from './config.js';
import { db } from './db.js';
import { toUser } from './mappers.js';

export const SESSION_COOKIE = 'anthem_session';
const SESSION_DAYS = 30;

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(hashToken(token), userId, expires.toISOString(), now.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

export function deleteSession(token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function userForToken(token: string): User | null {
  const hash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hash, new Date().toISOString()) as Record<string, unknown> | undefined;
  if (row) return toUser(row);

  const api = db
    .prepare(
      `SELECT u.*, t.role AS token_role FROM api_tokens t
       JOIN users u ON u.id = t.created_by
       WHERE t.token_hash = ?`,
    )
    .get(hash) as Record<string, unknown> | undefined;
  if (!api) return null;
  try {
    db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?').run(new Date().toISOString(), hash);
  } catch {
    // Ignore usage timestamp failures.
  }
  return { ...toUser(api), role: (api.token_role as User['role']) ?? 'viewer' };
}

export function tokenFromRequest(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  const cookie = request.cookies?.[SESSION_COOKIE];
  return cookie ?? null;
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: config.publicUrl.startsWith('https://'),
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function authenticate(request: FastifyRequest): Promise<void> {
  const token = tokenFromRequest(request);
  request.user = token ? userForToken(token) : null;
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.user) {
    await reply.code(401).send({ error: 'Sign in to continue.' });
  }
}

export function requireRole(...roles: Role[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!request.user) {
      await reply.code(401).send({ error: 'Sign in to continue.' });
      return;
    }
    if (!roles.includes(request.user.role)) {
      await reply.code(403).send({ error: 'You do not have permission to do that.' });
    }
  };
}

export function publicUser(user: User): User {
  return { ...user };
}
