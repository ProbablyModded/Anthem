import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import './restore-pending.js';
import { randomUUID } from 'node:crypto';
import { setThemeOverrides } from '@anthem/shared';
import { config } from './config.js';
import { db, settings } from './db.js';
import { authenticate } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { songRoutes } from './routes/songs.js';
import { mediaRoutes } from './routes/media.js';
import { serviceRoutes } from './routes/services.js';
import { settingsRoutes } from './routes/settings.js';
import { themeRoutes } from './routes/themes.js';
import { bibleRoutes } from './routes/bibles.js';
import { reportRoutes } from './routes/reports.js';
import { ccliRoutes } from './routes/ccli.js';
import { startCcliScheduler } from './ccli.js';
import { backupRoutes } from './routes/backup.js';
import { liveRoutes } from './routes/live.js';
import { diagnosticsRoutes } from './routes/diagnostics.js';
import { fontRoutes } from './routes/fonts.js';
import { adminRoutes } from './routes/admin.js';
import { presenceRoutes } from './routes/presence.js';
import { audienceRoutes } from './routes/audience.js';
import { podcastRoutes } from './routes/podcast.js';
import { syncRoutes } from './routes/sync.js';
import { signageRoutes } from './routes/signage.js';
import { spotifyRoutes } from './routes/spotify.js';
import { bandRoutes } from './routes/band.js';
import { planningCenterRoutes } from './routes/planning-center.js';
import { prepareSetup, setupRoutes } from './routes/setup.js';
import { noteApiChange } from './livesync.js';
import { enqueueTranscode } from './media.js';

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
  },
  bodyLimit: 12 * 1024 * 1024,
});

try {
  setThemeOverrides(JSON.parse(settings.get('themes', '{}')));
} catch {
  setThemeOverrides({});
}

await app.register(cookie);
await app.register(cors, {
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
});
await app.register(multipart, {
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
  },
});

app.addHook('onRequest', async (request, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  await authenticate(request, reply);
});

app.addHook('onResponse', async (request, reply) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return;
  if (!request.url.startsWith('/api/') || request.url.startsWith('/api/admin/audit') || reply.statusCode >= 400) return;
  // Editors report what they have selected many times a minute: not a change, not audited.
  if (request.url.includes('/presence/focus')) return;
  try {
    // Realtime: tell every client what changed, and publish service changes (live sync).
    noteApiChange(request.method, request.url, request.user ? { id: request.user.id, name: request.user.name } : null);
  } catch (error) {
    request.log.warn({ err: error }, 'change feed');
  }
  try {
    db.prepare(
      'INSERT INTO audit_log (id, user_id, user_name, method, path, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      randomUUID(),
      request.user?.id ?? null,
      request.user?.name ?? 'Anonymous',
      request.method,
      request.url.split('?')[0]!.slice(0, 500),
      reply.statusCode,
      new Date().toISOString(),
    );
  } catch {
    // Audit logging must never break the request.
  }
});

app.get('/api/health', async () => ({ ok: true, name: 'Anthem', version: '0.3.0' }));

await app.register(setupRoutes);
await app.register(authRoutes);
await app.register(userRoutes);
await app.register(songRoutes);
await app.register(mediaRoutes);
await app.register(serviceRoutes);
await app.register(settingsRoutes);
await app.register(themeRoutes);
await app.register(bibleRoutes);
await app.register(reportRoutes);
await app.register(ccliRoutes);
await app.register(backupRoutes);
await app.register(liveRoutes);
await app.register(diagnosticsRoutes);
await app.register(fontRoutes);
await app.register(adminRoutes);
await app.register(presenceRoutes);
await app.register(audienceRoutes);
await app.register(podcastRoutes);
await app.register(syncRoutes);
await app.register(signageRoutes);
await app.register(spotifyRoutes);
await app.register(bandRoutes);
await app.register(planningCenterRoutes);

// If the process stopped mid-transcode, queue those files again instead of
// leaving them stuck in "processing" forever.
const stuck = db.prepare("SELECT id FROM media WHERE status = 'processing'").all() as { id: string }[];
for (const media of stuck) enqueueTranscode(media.id);

const webIndex = join(config.webDist, 'index.html');
if (existsSync(webIndex)) {
  await app.register(fastifyStatic, {
    root: config.webDist,
    prefix: '/',
    decorateReply: true,
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Not found.' });
    }
    if (request.method === 'GET' && !request.url.includes('.')) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'Not found.' });
  });
} else {
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Not found.' });
    }
    return reply
      .code(404)
      .send({ error: 'The web app has not been built yet. Run npm run build:web, or use npm run dev for the Vite app.' });
  });
}

app.setErrorHandler((error, request, reply) => {
  const fastifyError = error as { statusCode?: number; message?: string };
  const status = fastifyError.statusCode && fastifyError.statusCode >= 400 ? fastifyError.statusCode : 500;
  if (status >= 500) request.log.error(error);
  const message =
    status === 413
      ? 'That upload is too large.'
      : status >= 500
        ? 'Something went wrong on the server.'
        : fastifyError.message ?? 'The request could not be completed.';
  return reply.code(status).send({ error: message });
});

const close = async () => {
  try {
    await app.close();
    db.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

try {
  await app.listen({ port: config.port, host: config.host });
  prepareSetup();
  startCcliScheduler();
  console.log(`[anthem] listening on ${config.publicUrl}`);
  console.log(`[anthem] data directory: ${config.dataDir}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
