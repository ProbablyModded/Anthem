import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role, User } from '@anthem/shared';
import { config } from './config.js';
import { db } from './db.js';
import { toUser } from './mappers.js';

export const SESSION_COOKIE = 'anthem_session';
/** "Keep me signed in": 90 days, renewed while the session is in use (sliding). */
export const REMEMBER_DAYS = 90;
/** Without "Keep me signed in": 12 hours, and the web cookie ends with the browser session. */
export const SHORT_SESSION_HOURS = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string, options: { remember?: boolean } = {}): { token: string; expiresAt: string; remember: boolean } {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const remember = options.remember !== false;
  const expires = new Date(now.getTime() + (remember ? REMEMBER_DAYS * DAY_MS : SHORT_SESSION_HOURS * 60 * 60 * 1000));
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(hashToken(token), userId, expires.toISOString(), now.toISOString());
  return { token, expiresAt: expires.toISOString(), remember };
}

/**
 * Sliding renewal for "Keep me signed in" sessions (those created for longer than a day):
 * once a session is past the first day of use, using it pushes its end back to 90 days from
 * now. Returns the new expiry when it was renewed (so the web cookie can be refreshed).
 */
export function renewSession(token: string): string | null {
  const hash = hashToken(token);
  const row = db.prepare('SELECT expires_at, created_at FROM sessions WHERE token_hash = ?').get(hash) as
    | { expires_at: string; created_at: string }
    | undefined;
  if (!row) return null;
  const now = Date.now();
  const expires = new Date(row.expires_at).getTime();
  const lifetime = expires - new Date(row.created_at).getTime();
  if (lifetime <= DAY_MS || expires <= now) return null;
  const next = now + REMEMBER_DAYS * DAY_MS;
  if (next - expires < DAY_MS) return null; // renew at most about once a day
  const nextIso = new Date(next).toISOString();
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(nextIso, hash);
  return nextIso;
}

/** Signs a user out everywhere except (optionally) one session. */
export function revokeOtherSessions(userId: string, keepToken?: string | null): void {
  if (keepToken) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, hashToken(keepToken));
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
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

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: string, persistent = true): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: config.publicUrl.startsWith('https://'),
    // Without "Keep me signed in" the cookie lasts only until the browser closes.
    ...(persistent ? { expires: new Date(expiresAt) } : {}),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function authenticate(request: FastifyRequest, reply?: FastifyReply): Promise<void> {
  const token = tokenFromRequest(request);
  request.user = token ? userForToken(token) : null;
  if (!token || !request.user) return;
  const renewed = renewSession(token);
  // Keep the browser's cookie in step with the renewed session.
  if (renewed && reply && request.cookies?.[SESSION_COOKIE] === token) setSessionCookie(reply, token, renewed);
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
