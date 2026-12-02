import type { ServerResponse } from 'node:http';
import type { FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../auth.js';

/** Where someone is working in the service editor (what they have selected). */
export interface PresenceFocus {
  itemId: string | null;
  slideId: string | null;
  elementIds: string[];
}

interface PresenceClient {
  /** One open editor tab (a person can have several). */
  connection: string;
  id: string;
  name: string;
  focus: PresenceFocus;
  focusedAt: number;
  response: ServerResponse;
}

const rooms = new Map<string, Set<PresenceClient>>();
const NO_FOCUS: PresenceFocus = { itemId: null, slideId: null, elementIds: [] };

/** One entry per person: their most recently active tab's focus. */
function listFor(serviceId: string): Array<{ id: string; name: string; focus: PresenceFocus }> {
  const people = new Map<string, PresenceClient>();
  for (const client of rooms.get(serviceId) ?? []) {
    const known = people.get(client.id);
    if (!known || client.focusedAt > known.focusedAt) people.set(client.id, client);
  }
  return [...people.values()].map((client) => ({ id: client.id, name: client.name, focus: client.focus }));
}

function broadcastFrame(serviceId: string, payload: unknown): void {
  const clients = rooms.get(serviceId);
  if (!clients) return;
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    try {
      client.response.write(frame);
    } catch {
      clients.delete(client);
    }
  }
}

function broadcast(serviceId: string): void {
  broadcastFrame(serviceId, { type: 'presence', users: listFor(serviceId) });
}

export function broadcastItemUpdate(
  serviceId: string,
  actorId: string,
  actorName: string,
  item: unknown,
): void {
  broadcastFrame(serviceId, { type: 'item-update', actorId, actorName, item });
}

export function broadcastServiceUpdate(
  serviceId: string,
  actorId: string,
  actorName: string,
  service: unknown,
): void {
  broadcastFrame(serviceId, { type: 'service-update', actorId, actorName, service });
}

const shortId = (value: unknown) => (typeof value === 'string' && value.length <= 80 ? value : null);

export const presenceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/services/:id/presence/events', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { conn?: string };
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    let clients = rooms.get(id);
    if (!clients) {
      clients = new Set();
      rooms.set(id, clients);
    }
    const client: PresenceClient = {
      connection: shortId(query.conn) ?? `${Date.now()}-${Math.random()}`,
      id: request.user!.id,
      name: request.user!.name || request.user!.email,
      focus: NO_FOCUS,
      focusedAt: Date.now(),
      response: reply.raw,
    };
    clients.add(client);
    reply.raw.write(`data: ${JSON.stringify({ users: listFor(id) })}\n\n`);
    broadcast(id);

    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(': keep-alive\n\n');
      } catch {
        // Close handler removes the client.
      }
    }, 20000);

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      const room = rooms.get(id);
      room?.delete(client);
      if (room && room.size === 0) rooms.delete(id);
      broadcast(id);
    });
  });

  /** "I'm working here": the item, slide and elements this tab has selected. */
  app.post('/api/services/:id/presence/focus', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { conn?: unknown; itemId?: unknown; slideId?: unknown; elementIds?: unknown };
    const connection = shortId(body.conn);
    const client = [...(rooms.get(id) ?? [])].find((entry) => entry.connection === connection && entry.id === request.user!.id);
    if (!client) return reply.code(404).send({ error: 'Not connected to this service.' });
    const focus: PresenceFocus = {
      itemId: shortId(body.itemId),
      slideId: shortId(body.slideId),
      elementIds: Array.isArray(body.elementIds) ? body.elementIds.map(shortId).filter((value): value is string => Boolean(value)).slice(0, 50) : [],
    };
    if (JSON.stringify(focus) !== JSON.stringify(client.focus)) {
      client.focus = focus;
      client.focusedAt = Date.now();
      broadcast(id);
    }
    return { ok: true };
  });
};
