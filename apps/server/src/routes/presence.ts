import type { ServerResponse } from 'node:http';
import type { FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../auth.js';

interface PresenceClient {
  id: string;
  name: string;
  response: ServerResponse;
}

const rooms = new Map<string, Set<PresenceClient>>();

function listFor(serviceId: string): Array<{ id: string; name: string }> {
  return [...(rooms.get(serviceId) ?? [])].map((client) => ({ id: client.id, name: client.name }));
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

export const presenceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/services/:id/presence/events', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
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
      id: request.user!.id,
      name: request.user!.name || request.user!.email,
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
};
