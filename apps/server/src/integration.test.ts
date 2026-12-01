/**
 * Integration tests: a real server (its own temporary data folder and port) driven over HTTP.
 * Covers auth (setup lock, sign-in, roles, sessions), service edit conflicts, and published
 * snapshot integrity.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { randomBytes } from 'node:crypto';

const port = 3900 + Math.floor(Math.random() * 500);
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), 'anthem-it-'));
const adminEmail = 'admin@anthem.test';
const adminPassword = `it-${randomBytes(9).toString('hex')}`;
let server: ChildProcess;

async function call(path: string, options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...options.headers,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, body: json };
}

async function login(email: string, password: string) {
  const result = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.token as string;
}

before(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      PORT: String(port),
      HOST: '127.0.0.1',
      PUBLIC_URL: base,
      ANTHEM_ADMIN_EMAIL: adminEmail,
      ANTHEM_ADMIN_PASSWORD: adminPassword,
    },
    stdio: 'ignore',
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error('The test server did not start.');
});

after(() => {
  server?.kill();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Windows may still hold the database for a moment; the OS cleans temp folders.
  }
});

describe('auth', () => {
  it('locks first-run setup once an account exists', async () => {
    assert.deepEqual((await call('/api/setup')).body, { needed: false, codeRequired: false });
    const attempt = await call('/api/setup', { method: 'POST', body: { name: 'X', email: 'x@y.z', password: 'long-enough-pass' } });
    assert.equal(attempt.status, 410);
  });

  it('signs in, rejects wrong passwords, and requires a session', async () => {
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: adminEmail, password: 'wrong-password' } })).status, 401);
    assert.equal((await call('/api/services')).status, 401);
    const token = await login(adminEmail, adminPassword);
    const me = await call('/api/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.role, 'admin');
    assert.equal(me.body.user.passwordHash, undefined);
  });

  it('enforces roles and ends sessions on sign-out', async () => {
    const admin = await login(adminEmail, adminPassword);
    const created = await call('/api/users', { method: 'POST', token: admin, body: { email: 'viewer@anthem.test', name: 'Viewer', password: 'viewer-pass-1', role: 'viewer' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const viewer = await login('viewer@anthem.test', 'viewer-pass-1');
    assert.equal((await call('/api/services', { token: viewer })).status, 200);
    assert.equal((await call('/api/services', { method: 'POST', token: viewer, body: { title: 'Nope' } })).status, 403);
    assert.equal((await call('/api/users', { method: 'POST', token: viewer, body: { email: 'a@b.c', name: 'A', password: 'whatever-1' } })).status, 403);
    assert.equal((await call('/api/auth/logout', { method: 'POST', token: viewer })).status, 200);
    assert.equal((await call('/api/auth/me', { token: viewer })).status, 401);
  });
});

describe('services', () => {
  it('rejects a stale item save with 409 and the current item', async () => {
    const token = await login(adminEmail, adminPassword);
    const service = (await call('/api/services', { method: 'POST', token, body: { title: 'Conflict test', serviceDate: '2026-12-06' } })).body.service;
    const added = await call(`/api/services/${service.id}/items`, { method: 'POST', token, body: { type: 'slides', title: 'Welcome' } });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    const item = added.body.item;
    const first = await call(`/api/services/${service.id}/items/${item.id}`, { method: 'PATCH', token, body: { title: 'Welcome (A)', baseUpdatedAt: item.updatedAt } });
    assert.equal(first.status, 200);
    // A second editor still holding the old version.
    await new Promise((done) => setTimeout(done, 5));
    const stale = await call(`/api/services/${service.id}/items/${item.id}`, { method: 'PATCH', token, body: { title: 'Welcome (B)', baseUpdatedAt: item.updatedAt } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.item.title, 'Welcome (A)');
  });

  it('publishes an immutable snapshot that later edits do not change', async () => {
    const token = await login(adminEmail, adminPassword);
    const service = (await call('/api/services', { method: 'POST', token, body: { title: 'Snapshot test', serviceDate: '2026-12-13' } })).body.service;
    assert.equal((await call(`/api/services/${service.id}/publish`, { method: 'POST', token })).status, 400, 'an empty service cannot be published');
    const item = (await call(`/api/services/${service.id}/items`, { method: 'POST', token, body: { type: 'slides', title: 'Opening' } })).body.item;
    const published = await call(`/api/services/${service.id}/publish`, { method: 'POST', token });
    assert.equal(published.status, 200, JSON.stringify(published.body));

    const first = (await call(`/api/services/${service.id}/snapshot`, { token })).body.snapshot;
    assert.equal(first.payload.service.id, service.id);
    assert.deepEqual(first.payload.items.map((entry: { title: string }) => entry.title), ['Opening']);
    assert.ok(Array.isArray(first.payload.media));

    // Edit the draft: the published snapshot stays as it was.
    await call(`/api/services/${service.id}/items/${item.id}`, { method: 'PATCH', token, body: { title: 'Changed after publish' } });
    const again = (await call(`/api/services/${service.id}/snapshot`, { token })).body.snapshot;
    assert.deepEqual(again.payload.items.map((entry: { title: string }) => entry.title), ['Opening']);
    assert.equal(again.version, first.version);

    // Publishing again makes a new version; the old one is still there.
    assert.equal((await call(`/api/services/${service.id}/publish`, { method: 'POST', token })).status, 200);
    const latest = (await call(`/api/services/${service.id}/snapshot`, { token })).body.snapshot;
    assert.ok(latest.version > first.version);
    assert.deepEqual(latest.payload.items.map((entry: { title: string }) => entry.title), ['Changed after publish']);
    const old = (await call(`/api/services/${service.id}/snapshot?version=${first.version}`, { token })).body.snapshot;
    assert.deepEqual(old.payload.items.map((entry: { title: string }) => entry.title), ['Opening']);
  });

  it('refuses to publish when referenced media is missing', async () => {
    const token = await login(adminEmail, adminPassword);
    const service = (await call('/api/services', { method: 'POST', token, body: { title: 'Media test', serviceDate: '2026-12-20' } })).body.service;
    const item = (await call(`/api/services/${service.id}/items`, { method: 'POST', token, body: { type: 'slides', title: 'Bg' } })).body.item;
    // A background for the whole item that points at media the library doesn't have.
    const patched = await call(`/api/services/${service.id}/items/${item.id}`, {
      method: 'PATCH',
      token,
      body: { meta: { ...item.meta, background: { type: 'media', mediaId: 'does-not-exist' } } },
    });
    assert.equal(patched.status, 200);
    const publish = await call(`/api/services/${service.id}/publish`, { method: 'POST', token });
    assert.equal(publish.status, 409);
    assert.match(publish.body.error, /missing/);
    assert.equal((await call(`/api/services/${service.id}/snapshot`, { token })).status, 404);
  });
});
