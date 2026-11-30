import type { Service, User } from '@anthem/shared';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface LoginResponse {
  token: string;
  user: User;
  expiresAt: string;
}

export function normalizeServer(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Enter the Anthem server address.');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

export async function serverRequest<T>(
  serverUrl: string,
  path: string,
  token: string | null,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${normalizeServer(serverUrl)}${path}`, {
    ...options,
    cache: 'no-store',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) payload = await response.json().catch(() => null);
  else payload = await response.text().catch(() => null);

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export async function login(
  serverUrl: string,
  email: string,
  password: string,
  code?: string,
): Promise<LoginResponse> {
  return serverRequest<LoginResponse>(serverUrl, '/api/auth/login', null, {
    method: 'POST',
    // The presenter always keeps its sign-in (90 days, renewed while in use).
    body: JSON.stringify({ email, password, remember: true, ...(code ? { code } : {}) }),
  });
}

export async function getMe(serverUrl: string, token: string): Promise<{ user: User }> {
  return serverRequest<{ user: User }>(serverUrl, '/api/auth/me', token);
}

export async function getServices(serverUrl: string, token: string): Promise<{ services: Service[] }> {
  return serverRequest<{ services: Service[] }>(serverUrl, '/api/services', token);
}

export async function spotifyPlay(
  serverUrl: string,
  token: string,
  serviceId: string,
): Promise<{ ok: boolean; device: string; playlist: string }> {
  return serverRequest(serverUrl, '/api/spotify/play', token, {
    method: 'POST',
    body: JSON.stringify({ serviceId }),
  });
}

export async function spotifyPause(serverUrl: string, token: string): Promise<{ ok: boolean }> {
  return serverRequest(serverUrl, '/api/spotify/pause', token, { method: 'POST', body: '{}' });
}

/** Section music (Pre-/Post-Service): fades in that section's playlist on the server's Spotify device. */
export async function spotifySectionStart(
  serverUrl: string,
  token: string,
  serviceId: string,
  section: 'pre' | 'post',
): Promise<{ ok: boolean; device: string; playlist: string; fading: boolean; note: string }> {
  return serverRequest(serverUrl, '/api/spotify/section/start', token, { method: 'POST', body: JSON.stringify({ serviceId, section }) });
}

/** Fades the music out over fadeMs and pauses. */
export async function spotifySectionStop(serverUrl: string, token: string, fadeMs: number): Promise<{ ok: boolean }> {
  return serverRequest(serverUrl, '/api/spotify/section/stop', token, { method: 'POST', body: JSON.stringify({ fadeMs }) });
}

/** Resumes with a short fade in. */
export async function spotifySectionResume(serverUrl: string, token: string, fadeMs: number, volume: number): Promise<{ ok: boolean }> {
  return serverRequest(serverUrl, '/api/spotify/section/resume', token, { method: 'POST', body: JSON.stringify({ fadeMs, volume }) });
}

export async function spotifyNowPlaying(serverUrl: string, token: string): Promise<{ isPlaying: boolean; track: string; artist: string }> {
  return serverRequest(serverUrl, '/api/spotify/now-playing', token);
}

export async function uploadAudio(
  serverUrl: string,
  token: string,
  blob: Blob,
  filename: string,
): Promise<{ media: { id: string; originalName: string } }> {
  const form = new FormData();
  form.append('file', new File([blob], filename, { type: blob.type || 'audio/webm' }));
  const response = await fetch(`${normalizeServer(serverUrl)}/api/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const payload = (await response.json().catch(() => null)) as
    | { media: { id: string; originalName: string }; error?: string }
    | null;
  if (!response.ok) throw new ApiError(payload?.error ?? 'Could not upload the recording.', response.status);
  if (!payload) throw new ApiError('The server returned an empty upload response.', 500);
  return payload;
}

export interface ServerChange {
  type: string;
  id?: string;
  version?: number;
  auto?: boolean;
}

/**
 * Listens to the server's change feed (/api/events) so published changes, band key requests and
 * song edits arrive at once instead of on the next 5-second poll. Reconnects on its own; the
 * 5-second poll stays as the fallback.
 */
export function watchServerChanges(serverUrl: string, token: string, onChange: (change: ServerChange) => void): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let delay = 1000;
  const run = async () => {
    while (!stopped) {
      controller = new AbortController();
      try {
        const response = await fetch(`${normalizeServer(serverUrl)}/api/events`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error(`events ${response.status}`);
        delay = 1000;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index: number;
          while ((index = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const data = frame
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim())
              .join('\n');
            if (!data) continue;
            try {
              onChange(JSON.parse(data) as ServerChange);
            } catch {
              // Ignore a malformed frame.
            }
          }
        }
      } catch {
        // Offline or the server restarted: retry below.
      }
      if (stopped) break;
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(30000, delay * 2);
    }
  };
  void run();
  return () => {
    stopped = true;
    controller?.abort();
  };
}
