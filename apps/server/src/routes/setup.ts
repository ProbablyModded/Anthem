/**
 * First-run setup: on a fresh install (no accounts yet) the first visit to the web app creates the
 * administrator: name, email, password and the church's name. It locks itself for good once any
 * account exists, so existing installs never see it.
 *
 * Reaching it from another computer needs the one-time setup code, which the server prints to its
 * log and writes to DATA_DIR/setup-code.txt (the Windows server app shows it). From the server
 * itself (localhost, not through a proxy) no code is needed.
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { db, settings } from '../db.js';
import { toUser } from '../mappers.js';
import { hashPassword } from '../password.js';
import { createSession, setSessionCookie } from '../auth.js';

const codePath = join(config.dataDir, 'setup-code.txt');
// No 0/O/1/I/L: the code is read off a screen and typed.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let setupCode = '';
let wrongCodes = 0;

export function accountCount(): number {
  return Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count);
}

export function setupNeeded(): boolean {
  return accountCount() === 0;
}

function newCode(): string {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((byte) => ALPHABET[byte % ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function issueCode(): void {
  setupCode = newCode();
  wrongCodes = 0;
  try {
    writeFileSync(codePath, `${setupCode}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // The log line below still has it.
  }
  console.log(`[anthem] First run: no accounts yet. Open ${config.publicUrl}/setup to create the administrator.`);
  console.log(`[anthem] Setup code (needed from other computers): ${setupCode}`);
}

function clearCode(): void {
  setupCode = '';
  try {
    rmSync(codePath, { force: true });
  } catch {
    // Harmless: the code no longer works once an account exists.
  }
}

/** Called at startup: a fresh install gets a setup code; an installed one drops any stale code file. */
export function prepareSetup(): void {
  if (setupNeeded()) issueCode();
  else clearCode();
}

/** The request comes from the server itself, not through a proxy. */
function isLocalRequest(request: FastifyRequest): boolean {
  const remote = request.socket.remoteAddress ?? '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  return loopback && !request.headers['x-forwarded-for'] && !request.headers.forwarded;
}

function sameCode(given: string, expected: string): boolean {
  const a = Buffer.from(given.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const b = Buffer.from(expected.replace(/[^A-Z0-9]/g, ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;

export const setupRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/setup', async (request) => {
    const needed = setupNeeded();
    return { needed, codeRequired: needed && !isLocalRequest(request) };
  });

  app.post('/api/setup', async (request, reply) => {
    if (!setupNeeded()) return reply.code(410).send({ error: 'Anthem is already set up. Sign in instead.' });
    const body = (request.body ?? {}) as { name?: unknown; email?: unknown; password?: unknown; churchName?: unknown; code?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const churchName = typeof body.churchName === 'string' ? body.churchName.trim().slice(0, 120) : '';
    const code = typeof body.code === 'string' ? body.code : '';

    if (!isLocalRequest(request)) {
      if (!setupCode) issueCode();
      if (!sameCode(code, setupCode)) {
        wrongCodes += 1;
        // Too many guesses: a new code (in the log and the code file) replaces the old one.
        if (wrongCodes >= 10) issueCode();
        return reply.code(403).send({ error: 'That setup code is not right. It is in the server log and in setup-code.txt in the data folder.', codeRequired: true });
      }
    }
    if (!name) return reply.code(400).send({ error: 'Enter your name.' });
    if (!EMAIL.test(email)) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (password.length < 10) return reply.code(400).send({ error: 'Use at least 10 characters for the password.' });
    if (password.trim().toLowerCase() === email || /^(.)\1+$/.test(password)) {
      return reply.code(400).send({ error: 'Choose a password that is harder to guess.' });
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      // Checked again inside the transaction, so two setup pages can't both create an admin.
      if (accountCount() > 0) {
        db.exec('ROLLBACK');
        return reply.code(410).send({ error: 'Anthem is already set up. Sign in instead.' });
      }
      db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id,
        email,
        name,
        hashPassword(password),
        'admin',
        now,
      );
      if (churchName) settings.set('churchName', churchName);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    clearCode();
    console.log('[anthem] First run: administrator account created; setup is now locked.');
    const user = toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>);
    const session = createSession(user.id, { remember: true });
    setSessionCookie(reply, session.token, session.expiresAt, session.remember);
    return { token: session.token, user, expiresAt: session.expiresAt };
  });
};
