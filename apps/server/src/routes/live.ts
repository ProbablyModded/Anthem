import type { ServerResponse } from 'node:http';
import type { FastifyPluginAsync } from 'fastify';
import type { TabletStageState } from '@anthem/shared';
import { requireAuth, requireRole } from '../auth.js';
import { recordFromLiveState } from '../ccli.js';

interface LiveEntry {
  state: TabletStageState;
  updatedAt: string;
}

const liveStates = new Map<string, LiveEntry>();
const subscribers = new Map<string, Set<ServerResponse>>();

export function getLiveState(serviceId: string): TabletStageState | null {
  return liveStates.get(serviceId)?.state ?? null;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.slice(0, 20000) : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sanitizeState(serviceId: string, body: Record<string, unknown>): TabletStageState {
  const overlay =
    body.overlay && typeof body.overlay === 'object' && !Array.isArray(body.overlay)
      ? {
          title: asString((body.overlay as Record<string, unknown>).title),
          text: asString((body.overlay as Record<string, unknown>).text),
        }
      : null;
  const layout = body.stageLayout === 'current' || body.stageLayout === 'next' ? body.stageLayout : 'current-next';
  const rawConfig =
    body.stageConfig && typeof body.stageConfig === 'object' && !Array.isArray(body.stageConfig)
      ? (body.stageConfig as Record<string, unknown>)
      : {};
  const stageConfig = {
    showClock: rawConfig.showClock !== false,
    showCountdown: rawConfig.showCountdown !== false,
    showNotes: rawConfig.showNotes !== false,
    showChords: rawConfig.showChords !== false,
  };

  return {
    serviceId,
    serviceTitle: asString(body.serviceTitle),
    live: asBoolean(body.live),
    black: asBoolean(body.black),
    index: Math.max(0, asNumber(body.index)),
    total: Math.max(0, asNumber(body.total)),
    itemTitle: asString(body.itemTitle),
    nextItemTitle: asString(body.nextItemTitle),
    currentText: asString(body.currentText),
    nextText: asString(body.nextText),
    currentLabel: asString(body.currentLabel),
    nextLabel: asString(body.nextLabel),
    currentNotes: asString(body.currentNotes),
    nextNotes: asString(body.nextNotes),
    chords: asString(body.chords),
    nextChords: asString(body.nextChords),
    songId: asString(body.songId),
    songKey: asString(body.songKey, '').slice(0, 20),
    tempo: asString(body.tempo, '').slice(0, 20),
    startedAt: typeof body.startedAt === 'string' ? body.startedAt : null,
    countdownTo: typeof body.countdownTo === 'string' ? body.countdownTo : null,
    overlay,
    stageMessage: typeof body.stageMessage === 'string' ? body.stageMessage.slice(0, 2000) : null,
    stageLayout: layout,
    stageConfig,
    updatedAt: new Date().toISOString(),
  };
}

function broadcast(serviceId: string, state: TabletStageState): void {
  const clients = subscribers.get(serviceId);
  if (!clients) return;
  const frame = `data: ${JSON.stringify(state)}\n\n`;
  for (const response of clients) {
    try {
      response.write(frame);
    } catch {
      clients.delete(response);
    }
  }
}

export const liveRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/live', { preHandler: requireAuth }, async () => ({
    services: [...liveStates.entries()]
      .map(([serviceId, entry]) => ({
        serviceId,
        serviceTitle: entry.state.serviceTitle,
        itemTitle: entry.state.itemTitle,
        live: entry.state.live,
        black: entry.state.black,
        index: entry.state.index,
        total: entry.state.total,
        updatedAt: entry.state.updatedAt,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  }));

  app.get('/api/live/:serviceId', { preHandler: requireAuth }, async (request, reply) => {
    const { serviceId } = request.params as { serviceId: string };
    const entry = liveStates.get(serviceId);
    if (!entry) return reply.code(404).send({ error: 'No live presenter state for this service.' });
    return { state: entry.state };
  });

  app.put('/api/live/:serviceId', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { serviceId } = request.params as { serviceId: string };
    const body = (request.body ?? {}) as Record<string, unknown>;
    const state = sanitizeState(serviceId, body);
    liveStates.set(serviceId, { state, updatedAt: state.updatedAt });
    broadcast(serviceId, state);
    // CCLI reporting counts the songs that actually reached the audience screens.
    recordFromLiveState(state);
    return { ok: true, updatedAt: state.updatedAt };
  });

  app.get('/api/live/:serviceId/events', { preHandler: requireAuth }, async (request, reply) => {
    const { serviceId } = request.params as { serviceId: string };
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    let clients = subscribers.get(serviceId);
    if (!clients) {
      clients = new Set();
      subscribers.set(serviceId, clients);
    }
    const client = reply.raw;
    clients.add(client);

    const entry = liveStates.get(serviceId);
    if (entry) client.write(`data: ${JSON.stringify(entry.state)}\n\n`);
    else client.write(': waiting for presenter\n\n');

    const heartbeat = setInterval(() => {
      try {
        client.write(': keep-alive\n\n');
      } catch {
        // The close handler removes the client.
      }
    }, 15000);

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      clients?.delete(client);
      if (clients && clients.size === 0) subscribers.delete(serviceId);
    });
  });
};
