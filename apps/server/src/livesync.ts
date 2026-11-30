import { db, settings } from './db.js';
import { emitChange } from './realtime.js';
import { publishService } from './routes/services.js';

/**
 * Live sync: every saved change to a service is published automatically a moment later, so
 * presenters and band tablets get it without anyone pressing Publish. Changes are debounced
 * (typing in the editor makes one snapshot, not one per keystroke), and the automatic snapshots of
 * one editing burst are folded together so the version history stays readable.
 *
 * Not published automatically: services that need a sign-off first (Settings → Require sign-off),
 * and services with media still transcoding (retried until it is ready).
 */

const DEBOUNCE_MS = 1500;
const RETRY_MS = 15000;
const MAX_RETRIES = 40;
/** Automatic snapshots closer together than this are folded into the newest one. */
const FOLD_WINDOW_MS = 10 * 60 * 1000;

const timers = new Map<string, { timer: NodeJS.Timeout; userId: string; retries: number }>();
/** Snapshots created by live sync in this run (manual publishes are never folded away). */
const autoSnapshots = new Map<string, { id: string; createdAt: number }[]>();

export function liveSyncEnabled(): boolean {
  return settings.get('liveSync', 'true') !== 'false';
}

export function scheduleAutoPublish(serviceId: string, userId: string, retries = 0, delay = DEBOUNCE_MS): void {
  if (!liveSyncEnabled() || !serviceId) return;
  const existing = timers.get(serviceId);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => runAutoPublish(serviceId), delay);
  timer.unref?.();
  timers.set(serviceId, { timer, userId, retries: existing && retries === 0 ? 0 : retries });
}

/** Services that show a song (after its lyrics, chords or files change). */
export function scheduleAutoPublishForSong(songId: string, userId: string): void {
  if (!liveSyncEnabled()) return;
  const rows = db
    .prepare("SELECT DISTINCT service_id FROM service_items WHERE type = 'song' AND (source_id = ? OR meta LIKE ?)")
    .all(songId, `%${songId}%`) as { service_id: string }[];
  for (const row of rows) scheduleAutoPublish(String(row.service_id), userId);
}

function runAutoPublish(serviceId: string): void {
  const entry = timers.get(serviceId);
  timers.delete(serviceId);
  if (!entry || !liveSyncEnabled()) return;
  const row = db.prepare('SELECT version, published_version FROM services WHERE id = ?').get(serviceId) as
    | { version: number; published_version: number | null }
    | undefined;
  if (!row) return;
  if (Number(row.published_version ?? 0) >= Number(row.version)) return; // nothing new
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(entry.userId) as { id: string } | undefined;
  const fallback = user ? null : (db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1").get() as { id: string } | undefined);
  const userId = user?.id ?? fallback?.id;
  if (!userId) return;
  try {
    const result = publishService(serviceId, userId);
    if (result.status === 200 && result.version !== undefined) {
      foldAutoSnapshots(serviceId, result.body);
      emitChange({ type: 'published', id: serviceId, version: result.version, auto: true });
      return;
    }
    if (result.reason === 'media' && entry.retries < MAX_RETRIES) {
      scheduleAutoPublish(serviceId, userId, entry.retries + 1, RETRY_MS);
    }
    // Sign-off required, or an empty service: it waits for a person, as before.
  } catch (error) {
    console.warn(`[anthem] live sync could not publish ${serviceId}:`, error instanceof Error ? error.message : error);
  }
}

function foldAutoSnapshots(serviceId: string, body: unknown): void {
  const snapshotId = (body as { snapshot?: { id?: string } } | null)?.snapshot?.id;
  if (!snapshotId) return;
  const now = Date.now();
  const list = (autoSnapshots.get(serviceId) ?? []).filter((entry) => now - entry.createdAt < FOLD_WINDOW_MS);
  for (const entry of list) {
    try {
      db.prepare('DELETE FROM snapshots WHERE id = ? AND service_id = ?').run(entry.id, serviceId);
    } catch {
      // A snapshot that can't be removed just stays in the history.
    }
  }
  autoSnapshots.set(serviceId, [{ id: snapshotId, createdAt: now }]);
}

/**
 * What a successful mutating API request changed, for the change feed and live sync. Called from
 * the server's onResponse hook, so every route (editor, presenter, tablets, API tokens) is covered.
 */
export function noteApiChange(method: string, url: string, user: { id: string; name: string } | null): void {
  const path = url.split('?')[0] ?? '';
  const actor = user ? { actorId: user.id, actorName: user.name } : {};
  let match = /^\/api\/services\/([^/]+)(\/.*)?$/.exec(path);
  if (match) {
    const id = decodeURIComponent(match[1]!);
    const rest = match[2] ?? '';
    if (rest === '/publish' || rest.startsWith('/presence') || rest.startsWith('/share')) return;
    if (method === 'DELETE' && rest === '') {
      emitChange({ type: 'service-deleted', id });
      return;
    }
    if (rest === '/items/order') {
      // The route emits its own event with the new order.
      if (user) scheduleAutoPublish(id, user.id);
      return;
    }
    if (rest.startsWith('/comments') || rest.startsWith('/approvals')) {
      emitChange({ type: 'service', id, ...actor });
      if (rest.startsWith('/approvals') && user) scheduleAutoPublish(id, user.id); // a sign-off can release a waiting change
      return;
    }
    emitChange({ type: 'service', id, ...actor });
    if (user) scheduleAutoPublish(id, user.id);
    return;
  }
  if (path === '/api/services' || path.startsWith('/api/templates/')) {
    emitChange({ type: 'services' });
    return;
  }
  match = /^\/api\/songs\/([^/]+)(\/.*)?$/.exec(path);
  if (match && match[1] !== 'import') {
    const id = decodeURIComponent(match[1]!);
    if (method === 'DELETE' && !match[2]) {
      emitChange({ type: 'song-deleted', id });
      return;
    }
    emitChange({ type: 'song', id, ...actor });
    if (user) scheduleAutoPublishForSong(id, user.id);
    return;
  }
  if (path.startsWith('/api/songs')) emitChange({ type: 'songs' });
}
