import { createHash } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { toUser } from '../mappers.js';
import { verifyPassword, hashPassword } from '../password.js';
import { createTotpSecret, otpauthUrl, verifyTotp } from '../totp.js';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  requireAuth,
  revokeOtherSessions,
  setSessionCookie,
  tokenFromRequest,
} from '../auth.js';

function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/api/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as { email?: unknown; password?: unknown; code?: unknown; remember?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!email || !password) return reply.code(400).send({ error: 'Email and password are required.' });

    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as Record<string, unknown> | undefined;
    if (!row || !verifyPassword(password, String(row.password_hash))) {
      return reply.code(401).send({ error: 'Email or password is incorrect.' });
    }

    if (Number(row.totp_enabled ?? 0) === 1) {
      if (!code) {
        return reply.code(401).send({
          error: 'Enter the six-digit code from your authenticator app.',
          twoFactorRequired: true,
        });
      }
      if (!verifyTotp(String(row.totp_secret ?? ''), code)) {
        return reply.code(401).send({
          error: 'That authenticator code is not valid.',
          twoFactorRequired: true,
        });
      }
    }

    const user = toUser(row);
    // "Keep me signed in" is on unless the sign-in form turns it off.
    const session = createSession(user.id, { remember: body.remember !== false });
    setSessionCookie(reply, session.token, session.expiresAt, session.remember);
    return { token: session.token, user, expiresAt: session.expiresAt };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = tokenFromRequest(request);
    if (token) deleteSession(token);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request) => {
    return { user: request.user };
  });

  app.get('/api/auth/2fa/status', { preHandler: requireAuth }, async (request) => {
    const row = db.prepare('SELECT totp_enabled FROM users WHERE id = ?').get(request.user!.id) as
      | Record<string, unknown>
      | undefined;
    return { enabled: Number(row?.totp_enabled ?? 0) === 1 };
  });

  app.post('/api/auth/2fa/setup', { preHandler: requireAuth }, async (request) => {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(request.user!.id) as Record<string, unknown>;
    if (Number(row.totp_enabled ?? 0) === 1) {
      return { enabled: true };
    }
    const secret = typeof row.totp_secret === 'string' && row.totp_secret ? row.totp_secret : createTotpSecret();
    db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, request.user!.id);
    return {
      enabled: false,
      secret,
      otpauth: otpauthUrl(secret, request.user!.email),
    };
  });

  app.post('/api/auth/2fa/enable', { preHandler: requireAuth }, async (request, reply) => {
    const body = (request.body ?? {}) as { code?: unknown };
    const code = typeof body.code === 'string' ? body.code : '';
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(request.user!.id) as Record<string, unknown>;
    if (!verifyTotp(String(row.totp_secret ?? ''), code)) {
      return reply.code(400).send({ error: 'That authenticator code is not valid.' });
    }
    db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(request.user!.id);
    return { ok: true, enabled: true };
  });

  app.post('/api/auth/2fa/disable', { preHandler: requireAuth }, async (request, reply) => {
    const body = (request.body ?? {}) as { password?: unknown };
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(request.user!.id) as Record<string, unknown>;
    if (!verifyPassword(typeof body.password === 'string' ? body.password : '', String(row.password_hash))) {
      return reply.code(400).send({ error: 'Password is incorrect.' });
    }
    db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = '' WHERE id = ?").run(request.user!.id);
    return { ok: true, enabled: false };
  });

  app.post('/api/auth/reset', async (request, reply) => {
    const body = (request.body ?? {}) as { token?: unknown; password?: unknown };
    const token = typeof body.token === 'string' ? body.token : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 8) return reply.code(400).send({ error: 'Use at least 8 characters for the new password.' });
    const row = db
      .prepare('SELECT * FROM password_resets WHERE token_hash = ? AND expires_at > ?')
      .get(hashResetToken(token), new Date().toISOString()) as Record<string, unknown> | undefined;
    if (!row) return reply.code(400).send({ error: 'That reset link is invalid or has expired.' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), String(row.user_id));
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(String(row.user_id));
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(String(row.user_id));
    return { ok: true };
  });

  app.post('/api/auth/change-password', { preHandler: requireAuth }, async (request, reply) => {
    const body = (request.body ?? {}) as { currentPassword?: unknown; newPassword?: unknown };
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < 8) return reply.code(400).send({ error: 'Use at least 8 characters for the new password.' });

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(request.user!.id) as Record<string, unknown>;
    if (!verifyPassword(currentPassword, String(row.password_hash))) {
      return reply.code(400).send({ error: 'Current password is incorrect.' });
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), request.user!.id);
    // Every other device is signed out; this one stays signed in.
    const current = tokenFromRequest(request);
    revokeOtherSessions(request.user!.id, current);
    if (current) return { ok: true, token: current };
    const session = createSession(request.user!.id);
    setSessionCookie(reply, session.token, session.expiresAt);
    return { ok: true, token: session.token };
  });
};
