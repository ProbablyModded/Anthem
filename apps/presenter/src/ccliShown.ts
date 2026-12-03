/**
 * CCLI reporting: remembers each song the audience saw (live, not black or cleared) and sends the
 * list to the server. The list is kept on this computer until the server has it, so a service run
 * offline is still reported once the presenter is back online.
 */
import { shownSong, type LiveSongState } from '@anthem/shared';
import { normalizeServer } from './api';

interface ShownEvent {
  serviceId: string;
  songId: string;
  shownAt: string;
}

const KEY = 'anthem.ccliShownQueue';
const recorded = new Set<string>();
let flushing = false;

function readQueue(): ShownEvent[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry.serviceId === 'string' && typeof entry.songId === 'string') : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: ShownEvent[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(queue.slice(-2000)));
  } catch {
    // Storage full or blocked: the live relay still records songs while online.
  }
}

/** Notes the song on screen now (once per service and song), then tries to send the list. */
export function noteShownSong(state: LiveSongState, server: { serverUrl: string; token: string } | null): void {
  const shown = shownSong(state);
  if (!shown) return;
  const key = `${shown.serviceId}\u0000${shown.songId}`;
  if (recorded.has(key)) return;
  recorded.add(key);
  writeQueue([...readQueue(), { ...shown, shownAt: new Date().toISOString() }]);
  if (server) void flushShownSongs(server);
}

/** Sends songs that the server doesn't have yet. Safe to call often. */
export async function flushShownSongs(server: { serverUrl: string; token: string }): Promise<void> {
  if (flushing || !server.serverUrl || !server.token) return;
  const queue = readQueue();
  if (!queue.length) return;
  let base: string;
  try {
    base = normalizeServer(server.serverUrl);
  } catch {
    return;
  }
  flushing = true;
  try {
    const batch = queue.slice(0, 500);
    const response = await fetch(`${base}/api/ccli/shown`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${server.token}` },
      body: JSON.stringify({ events: batch }),
    });
    // 4xx (an older server without CCLI reporting, or a viewer account) won't succeed later either.
    if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 429)) {
      const sent = new Set(batch.map((entry) => `${entry.serviceId}\u0000${entry.songId}\u0000${entry.shownAt}`));
      writeQueue(readQueue().filter((entry) => !sent.has(`${entry.serviceId}\u0000${entry.songId}\u0000${entry.shownAt}`)));
    }
  } catch {
    // Offline: try again later.
  } finally {
    flushing = false;
  }
}
