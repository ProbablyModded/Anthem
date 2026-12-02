/**
 * Test helpers: start a real Anthem server on its own temporary data folder and port, and call it
 * over HTTP. Used by the integration tests.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface TestServer {
  base: string;
  dataDir: string;
  adminEmail: string;
  adminPassword: string;
  stop: () => Promise<void>;
  start: () => Promise<void>;
  call: (path: string, options?: CallOptions) => Promise<{ status: number; body: any; raw: Buffer }>;
  login: (email?: string, password?: string) => Promise<string>;
  cleanup: () => void;
}

interface CallOptions {
  method?: string;
  token?: string;
  body?: unknown;
  form?: FormData;
}

export async function startTestServer(options: { dataDir?: string; adminEmail?: string; adminPassword?: string; env?: Record<string, string> } = {}): Promise<TestServer> {
  const port = 3900 + Math.floor(Math.random() * 2000);
  const base = `http://127.0.0.1:${port}`;
  const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), 'anthem-it-'));
  const adminEmail = options.adminEmail ?? 'admin@anthem.test';
  const adminPassword = options.adminPassword ?? `it-${randomBytes(9).toString('hex')}`;
  let child: ChildProcess | null = null;

  const start = async () => {
    child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: resolve(import.meta.dirname, '..'),
      env: {
        ...process.env,
        DATA_DIR: dataDir,
        PORT: String(port),
        HOST: '127.0.0.1',
        PUBLIC_URL: base,
        ANTHEM_ADMIN_EMAIL: adminEmail,
        ANTHEM_ADMIN_PASSWORD: adminPassword,
        ...options.env,
      },
      stdio: 'ignore',
    });
    for (let attempt = 0; attempt < 360; attempt += 1) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) return;
      } catch {
        // Not up yet.
      }
      if (child.exitCode !== null) throw new Error(`The test server exited (${child.exitCode}).`);
      await new Promise((done) => setTimeout(done, 250));
    }
    throw new Error('The test server did not start.');
  };

  const stop = async () => {
    const current = child;
    child = null;
    if (!current || current.exitCode !== null) return;
    await new Promise<void>((done) => {
      current.once('exit', () => done());
      current.kill();
    });
  };

  const call: TestServer['call'] = async (path, callOptions = {}) => {
    const response = await fetch(`${base}${path}`, {
      method: callOptions.method ?? 'GET',
      headers: {
        ...(callOptions.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(callOptions.token ? { authorization: `Bearer ${callOptions.token}` } : {}),
      },
      body: callOptions.form ?? (callOptions.body !== undefined ? JSON.stringify(callOptions.body) : undefined),
    });
    const raw = Buffer.from(await response.arrayBuffer());
    let body: any = null;
    try {
      body = raw.length ? JSON.parse(raw.toString('utf8')) : null;
    } catch {
      body = null;
    }
    return { status: response.status, body, raw };
  };

  const login: TestServer['login'] = async (email = adminEmail, password = adminPassword) => {
    const result = await call('/api/auth/login', { method: 'POST', body: { email, password } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.token as string;
  };

  const cleanup = () => {
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // Windows may still hold the database for a moment; the OS cleans temp folders.
    }
  };

  await start();
  return { base, dataDir, adminEmail, adminPassword, stop, start, call, login, cleanup };
}
