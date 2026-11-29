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
