import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../config.js';
import { db, settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';

interface SpotifyTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: string;
}

const SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
  'playlist-read-collaborative',
].join(' ');

function clientId(): string {
  return (process.env.SPOTIFY_CLIENT_ID ?? settings.get('spotifyClientId', '')).trim();
}

function clientSecret(): string {
  return (process.env.SPOTIFY_CLIENT_SECRET ?? settings.get('spotifyClientSecret', '')).trim();
}

function redirectUri(): string {
  return (process.env.SPOTIFY_REDIRECT_URI ?? `${config.publicUrl.replace(/\/+$/, '')}/api/spotify/callback`).trim();
}

function configured(): boolean {
  return Boolean(clientId() && clientSecret());
}

function readTokens(): SpotifyTokens | null {
  try {
    const parsed = JSON.parse(settings.get('spotifyTokens', 'null')) as SpotifyTokens | null;
    return parsed?.accessToken && parsed.refreshToken ? parsed : null;
  } catch {
    return null;
  }
}

function writeTokens(tokens: SpotifyTokens): void {
  settings.set('spotifyTokens', JSON.stringify(tokens));
}

async function exchangeToken(body: URLSearchParams): Promise<SpotifyTokens> {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId()}:${clientSecret()}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  const payload = (await response.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string }
    | null;
  if (!response.ok || !payload?.access_token) {
    throw new Error(payload?.error_description ?? payload?.error ?? 'Spotify token exchange failed.');
  }
  const current = readTokens();
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? current?.refreshToken ?? '',
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    user: current?.user ?? '',
  };
}

async function accessToken(): Promise<string> {
  const tokens = readTokens();
  if (!tokens) throw new Error('Spotify is not connected.');
  if (tokens.expiresAt > Date.now() + 60_000) return tokens.accessToken;
  const params = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
  const refreshed = await exchangeToken(params);
  writeTokens({ ...refreshed, user: tokens.user });
  return refreshed.accessToken;
}

async function spotifyFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const response = await fetch(`https://api.spotify.com/v1${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (response.status === 401) {
    const tokens = readTokens();
    if (tokens) {
      const refreshed = await exchangeToken(
        new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }),
      );
      writeTokens({ ...refreshed, user: tokens.user });
      return spotifyFetch(path, options);
    }
  }
  return response;
}

async function deviceId(): Promise<{ id: string; name: string }> {
  const preferred = settings.get('spotifyDeviceId', '');
  const response = await spotifyFetch('/me/player/devices');
  if (!response.ok) throw new Error('Could not read Spotify devices.');
  const payload = (await response.json()) as {
    devices?: Array<{ id?: string; name?: string; is_active?: boolean; type?: string }>;
  };
  const devices = payload.devices ?? [];
  const chosen = devices.find((device) => device.id === preferred) ?? devices.find((device) => device.is_active) ?? devices[0];
  if (!chosen?.id) throw new Error('Open Spotify on a phone or computer first, then try again.');
  return { id: chosen.id, name: chosen.name ?? chosen.type ?? 'Spotify device' };
}

export const spotifyRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/spotify/status', { preHandler: requireAuth }, async () => {
    const tokens = readTokens();
    return {
      configured: configured(),
      connected: Boolean(tokens),
      user: tokens?.user ?? '',
      redirectUri: redirectUri(),
      deviceId: settings.get('spotifyDeviceId', ''),
      deviceName: settings.get('spotifyDeviceName', ''),
    };
  });

  app.put('/api/spotify/config', { preHandler: requireRole('admin') }, async (request) => {
    const body = (request.body ?? {}) as { clientId?: unknown; clientSecret?: unknown };
    if (typeof body.clientId === 'string') settings.set('spotifyClientId', body.clientId.trim().slice(0, 300));
    if (typeof body.clientSecret === 'string') settings.set('spotifyClientSecret', body.clientSecret.trim().slice(0, 300));
    return { configured: configured(), redirectUri: redirectUri() };
  });

  app.get('/api/spotify/connect', { preHandler: requireRole('admin') }, async (_request, reply) => {
    if (!configured()) {
      return reply.code(400).send({
        error: 'Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET, or save them in Settings first.',
      });
    }
    const state = randomBytes(18).toString('base64url');
    settings.set('spotifyOAuthState', state);
    const params = new URLSearchParams({
      client_id: clientId(),
      response_type: 'code',
      redirect_uri: redirectUri(),
      scope: SCOPES,
      state,
      show_dialog: 'true',
    });
    return { url: `https://accounts.spotify.com/authorize?${params.toString()}` };
  });

  app.get('/api/spotify/callback', async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };
    if (query.error) return reply.redirect(`${config.publicUrl.replace(/\/+$/, '')}/settings?spotify=denied`);
    if (!query.code || !query.state || query.state !== settings.get('spotifyOAuthState', '')) {
      return reply.code(400).send({ error: 'Spotify authorization state did not match.' });
    }
    try {
      const tokens = await exchangeToken(
        new URLSearchParams({ grant_type: 'authorization_code', code: query.code, redirect_uri: redirectUri() }),
      );
      const profileResponse = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      });
      const profile = (await profileResponse.json().catch(() => null)) as { display_name?: string; id?: string } | null;
      writeTokens({ ...tokens, user: profile?.display_name ?? profile?.id ?? 'Spotify' });
      settings.set('spotifyOAuthState', '');
      return reply.redirect(`${config.publicUrl.replace(/\/+$/, '')}/settings?spotify=connected`);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Spotify authorization failed.' });
    }
  });

  app.post('/api/spotify/disconnect', { preHandler: requireRole('admin') }, async () => {
    settings.set('spotifyTokens', 'null');
    settings.set('spotifyDeviceId', '');
    settings.set('spotifyDeviceName', '');
    return { ok: true };
  });

  app.get('/api/spotify/playlists', { preHandler: requireAuth }, async (_request, reply) => {
    try {
      const response = await spotifyFetch('/me/playlists?limit=50');
      if (!response.ok) return reply.code(502).send({ error: 'Could not load Spotify playlists.' });
      const payload = (await response.json()) as {
        items?: Array<{
          id?: string;
          name?: string;
          uri?: string;
          images?: Array<{ url?: string }>;
          tracks?: { total?: number };
          owner?: { display_name?: string };
        }>;
      };
      return {
        playlists: (payload.items ?? [])
          .filter((item) => item.id && item.name)
          .map((item) => ({
            id: item.id!,
            name: item.name!,
            uri: item.uri ?? `spotify:playlist:${item.id}`,
            image: item.images?.[0]?.url ?? '',
            tracks: item.tracks?.total ?? 0,
            owner: item.owner?.display_name ?? '',
          })),
      };
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'Spotify is not connected.' });
    }
  });

  app.get('/api/spotify/devices', { preHandler: requireAuth }, async (_request, reply) => {
    try {
      const response = await spotifyFetch('/me/player/devices');
      if (!response.ok) return reply.code(502).send({ error: 'Could not load Spotify devices.' });
      const payload = (await response.json()) as {
        devices?: Array<{ id?: string; name?: string; type?: string; is_active?: boolean }>;
      };
      return {
        devices: (payload.devices ?? [])
          .filter((device) => device.id)
          .map((device) => ({
            id: device.id!,
            name: device.name ?? device.type ?? 'Spotify device',
            type: device.type ?? '',
            active: Boolean(device.is_active),
          })),
      };
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'Spotify is not connected.' });
    }
  });

  app.put('/api/spotify/device', { preHandler: requireRole('admin') }, async (request) => {
    const body = (request.body ?? {}) as { id?: unknown; name?: unknown };
    settings.set('spotifyDeviceId', typeof body.id === 'string' ? body.id.slice(0, 200) : '');
    settings.set('spotifyDeviceName', typeof body.name === 'string' ? body.name.slice(0, 200) : '');
    return { ok: true };
  });

  app.post('/api/spotify/play', { preHandler: requireAuth }, async (request, reply) => {
    const body = (request.body ?? {}) as { serviceId?: unknown };
    const serviceId = typeof body.serviceId === 'string' ? body.serviceId : '';
    const service = db
      .prepare('SELECT spotify_playlist_id, spotify_playlist_name FROM services WHERE id = ?')
      .get(serviceId) as { spotify_playlist_id?: string; spotify_playlist_name?: string } | undefined;
    if (!service?.spotify_playlist_id) {
      return reply.code(409).send({ error: 'Choose a Spotify playlist for this service first.' });
    }
    try {
      const device = await deviceId();
      const play = (id: string) =>
        spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify({ context_uri: `spotify:playlist:${service.spotify_playlist_id}` }),
        });
      let response = await play(device.id);
      if (response.status === 404) {
        await spotifyFetch('/me/player', {
          method: 'PUT',
          body: JSON.stringify({ device_ids: [device.id], play: false }),
        });
        response = await play(device.id);
      }
      if (!response.ok) {
        return reply.code(502).send({ error: 'Spotify could not start that playlist on the selected device.' });
      }
      await spotifyFetch(`/me/player/repeat?state=context&device_id=${encodeURIComponent(device.id)}`, {
        method: 'PUT',
      }).catch(() => undefined);
      return { ok: true, device: device.name, playlist: service.spotify_playlist_name ?? '' };
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'Spotify playback failed.' });
    }
  });

  app.post('/api/spotify/pause', { preHandler: requireAuth }, async (_request, reply) => {
    try {
      const response = await spotifyFetch('/me/player/pause', { method: 'PUT' });
      if (response.status === 404) return { ok: true };
      if (!response.ok) return reply.code(502).send({ error: 'Spotify could not pause playback.' });
      return { ok: true };
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'Spotify is not connected.' });
    }
  });
};
