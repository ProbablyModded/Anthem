import type { ServerResponse } from 'node:http';

/**
 * The server-wide change feed (GET /api/events): every signed-in client (web editor, presenter,
 * band tablets) hears about changes to services, songs and key requests the moment they are saved,
 * and refetches what it shows. Events carry ids, never content, so the feed needs no per-role
 * filtering beyond being signed in.
 */
export type ChangeEvent =
  | { type: 'service'; id: string; version?: number; actorId?: string; actorName?: string }
  | { type: 'service-order'; id: string; ids: string[]; actorId?: string; actorName?: string }
  | { type: 'service-deleted'; id: string }
  | { type: 'services' }
  | { type: 'published'; id: string; version: number; auto: boolean }
  | { type: 'song'; id: string; actorId?: string; actorName?: string }
  | { type: 'song-deleted'; id: string }
  | { type: 'songs' }
  | { type: 'key-requests' };

interface Client {
  userId: string;
  response: ServerResponse;
}

const clients = new Set<Client>();

export function addChangeClient(userId: string, response: ServerResponse): () => void {
  const client = { userId, response };
  clients.add(client);
  return () => clients.delete(client);
}

export function emitChange(event: ChangeEvent): void {
  const frame = `data: ${JSON.stringify({ ...event, at: new Date().toISOString() })}\n\n`;
  for (const client of clients) {
    try {
      client.response.write(frame);
    } catch {
      clients.delete(client);
    }
  }
}

export function changeClientCount(): number {
  return clients.size;
}
