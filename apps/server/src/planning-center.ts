/**
 * Planning Center (https://api.planningcenteronline.com): the church-wide connection, the API
 * client and the OAuth helpers. Routes live in routes/planning-center.ts; turning a plan into an
 * Anthem service lives in planning-center-import.ts.
 *
 * Two ways to connect, both stored on the server only:
 *  - OAuth 2.0 (authorization code + PKCE): the church's own Planning Center OAuth application
 *    (client id + secret from PCO_CLIENT_ID / PCO_CLIENT_SECRET or Settings). Access tokens last
 *    2 hours and are refreshed with the refresh token (which Planning Center honours for 90 days).
 *  - Personal access token (application id + secret, HTTP Basic): the simplest single-church setup.
 *
 * The client follows Planning Center's published rules: a User-Agent on every request, the
 * 100-requests-per-20-seconds limit (read back from the X-PCO-API-Request-Rate-* headers, never
 * hard-coded beyond the starting guess), Retry-After on 429, and JSON:API pagination via links.next.
 */
import { createHash, randomBytes } from 'node:crypto';
import { settings } from './db.js';
import { config } from './config.js';

export const PCO_SCOPES = ['services', 'people'] as const;
const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_MARGIN_MS = 60 * 1000;

/* ------------------------------------------------------------------------------------------ */
/* Configuration                                                                               */
/* ------------------------------------------------------------------------------------------ */

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}

/** API and OAuth host. Overridable so tests can point it at a local stand-in. */
export function pcoBaseUrl(): string {
  return (env('PCO_API_URL') || 'https://api.planningcenteronline.com').replace(/\/+$/, '');
}

export function pcoUserAgent(): string {
  return env('PCO_USER_AGENT') || 'Anthem/0.3.0 (self-hosted worship presentation)';
}

export function pcoClientId(): string {
  return env('PCO_CLIENT_ID') || settings.get('pcoClientId', '').trim();
}

export function pcoClientSecret(): string {
  return env('PCO_CLIENT_SECRET') || settings.get('pcoClientSecret', '').trim();
}

export function pcoRedirectUri(): string {
  return env('PCO_REDIRECT_URI') || `${config.publicUrl.replace(/\/+$/, '')}/api/planning-center/callback`;
}

export function oauthConfigured(): boolean {
  return Boolean(pcoClientId() && pcoClientSecret());
}

export function credentialsFromEnvironment(): boolean {
  return Boolean(env('PCO_CLIENT_ID') || env('PCO_APP_ID'));
}

/* ------------------------------------------------------------------------------------------ */
/* Stored connection                                                                           */
/* ------------------------------------------------------------------------------------------ */

export interface PcoConnection {
  mode: 'oauth' | 'pat';
  /** OAuth only. */
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  /** Personal access token only. */
  appId?: string;
  secret?: string;
  organizationId: string;
  organizationName: string;
  /** The Planning Center person who connected (the account the API acts as). */
  personId: string;
  personName: string;
  connectedAt: string;
  /** Set when a refresh was refused: an administrator has to connect again. */
  needsReconnect?: boolean;
}

export function readConnection(): PcoConnection | null {
  // A personal access token in the environment always wins (scripted installs).
  if (env('PCO_APP_ID') && env('PCO_SECRET')) {
    const stored = parseConnection(settings.get('pcoConnection', 'null'));
    return {
      mode: 'pat',
      appId: env('PCO_APP_ID'),
      secret: env('PCO_SECRET'),
      organizationId: stored?.mode === 'pat' ? stored.organizationId : '',
      organizationName: stored?.mode === 'pat' ? stored.organizationName : '',
      personId: stored?.mode === 'pat' ? stored.personId : '',
      personName: stored?.mode === 'pat' ? stored.personName : '',
      connectedAt: stored?.connectedAt ?? '',
    };
  }
  return parseConnection(settings.get('pcoConnection', 'null'));
}

function parseConnection(raw: string): PcoConnection | null {
  try {
    const value = JSON.parse(raw) as PcoConnection | null;
    if (!value || typeof value !== 'object') return null;
    if (value.mode === 'oauth' && value.accessToken && value.refreshToken) return value;
    if (value.mode === 'pat' && value.appId && value.secret) return value;
    return null;
  } catch {
    return null;
  }
}

export function writeConnection(connection: PcoConnection | null): void {
  settings.set('pcoConnection', JSON.stringify(connection));
}

/* ------------------------------------------------------------------------------------------ */
/* Errors                                                                                      */
/* ------------------------------------------------------------------------------------------ */

export class PcoError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'PcoError';
    this.status = status;
  }
}

async function errorDetail(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as
    | { errors?: Array<{ detail?: string; title?: string }>; error_description?: string; error?: string }
    | null;
  return body?.errors?.[0]?.detail ?? body?.errors?.[0]?.title ?? body?.error_description ?? body?.error ?? '';
}

/* ------------------------------------------------------------------------------------------ */
/* Rate limiting                                                                               */
/* ------------------------------------------------------------------------------------------ */

/**
 * A sliding-window limiter that learns the real limit from Planning Center's response headers.
 * Starts at 100 requests / 20 s (the documented default) and keeps a small safety margin.
 */
export class RateLimiter {
  private stamps: number[] = [];
  limit: number;
  periodMs: number;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;

  constructor(options: { limit?: number; periodMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    this.limit = options.limit ?? 100;
    this.periodMs = options.periodMs ?? 20_000;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  /** Waits until another request fits in the window, then counts it. */
  async take(): Promise<void> {
    for (;;) {
      const now = this.now();
      this.stamps = this.stamps.filter((stamp) => stamp > now - this.periodMs);
      const budget = Math.max(1, this.limit - 2);
      if (this.stamps.length < budget) {
        this.stamps.push(now);
        return;
      }
      await this.sleep(Math.max(10, this.stamps[0]! + this.periodMs - now));
    }
  }

  /** Reads X-PCO-API-Request-Rate-Limit / -Period / -Count. */
  observe(headers: Headers): void {
    const limit = Number(headers.get('x-pco-api-request-rate-limit'));
    if (Number.isFinite(limit) && limit > 0) this.limit = limit;
    const period = /(\d+)\s*second/i.exec(headers.get('x-pco-api-request-rate-period') ?? '');
    if (period) this.periodMs = Number(period[1]) * 1000;
    const count = Number(headers.get('x-pco-api-request-rate-count'));
    // The server counted more than we did (another app on the same account): catch up.
    if (Number.isFinite(count) && count > this.stamps.length) {
      const now = this.now();
      while (this.stamps.length < Math.min(count, this.limit)) this.stamps.unshift(now);
    }
  }
}

const limiter = new RateLimiter();

/* ------------------------------------------------------------------------------------------ */
/* OAuth                                                                                       */
/* ------------------------------------------------------------------------------------------ */

export type OAuthPurpose = 'connect' | 'link' | 'login';

interface PendingState {
  purpose: OAuthPurpose;
  verifier: string;
  userId?: string;
  remember?: boolean;
  createdAt: number;
}

function readStates(): Record<string, PendingState> {
  try {
    const parsed = JSON.parse(settings.get('pcoOAuthStates', '{}')) as Record<string, PendingState>;
    const fresh: Record<string, PendingState> = {};
    for (const [key, value] of Object.entries(parsed ?? {})) {
      if (value && Date.now() - value.createdAt < STATE_TTL_MS) fresh[key] = value;
    }
    return fresh;
  } catch {
    return {};
  }
}

/** Builds the Planning Center sign-in URL for one purpose, with state and PKCE (S256). */
export function authorizeUrl(purpose: OAuthPurpose, extra: { userId?: string; remember?: boolean } = {}): string {
  const state = randomBytes(18).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const states = readStates();
  states[state] = { purpose, verifier, createdAt: Date.now(), ...extra };
  settings.set('pcoOAuthStates', JSON.stringify(states));
  const params = new URLSearchParams({
    client_id: pcoClientId(),
    redirect_uri: pcoRedirectUri(),
    response_type: 'code',
    // Signing in and linking only need to know who the person is.
    scope: purpose === 'connect' ? PCO_SCOPES.join(' ') : 'openid',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  if (purpose !== 'connect') params.set('prompt', 'select_account');
  return `${pcoBaseUrl()}/oauth/authorize?${params.toString()}`;
}

/** Uses up a state from the callback (each state works once). */
export function takeState(state: string): PendingState | null {
  const states = readStates();
  const pending = states[state];
  if (!pending) return null;
  delete states[state];
  settings.set('pcoOAuthStates', JSON.stringify(states));
  return pending;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  idToken: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenSet> {
  const response = await fetch(`${pcoBaseUrl()}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': pcoUserAgent() },
    body: JSON.stringify({ client_id: pcoClientId(), client_secret: pcoClientSecret(), ...body }),
  });
  const payload = (await response.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string; error_description?: string }
    | null;
  if (!response.ok || !payload?.access_token) {
    const error = new PcoError(payload?.error_description ?? payload?.error ?? 'Planning Center did not accept the sign-in.', response.status >= 500 ? 502 : 400);
    (error as PcoError & { oauthError?: string }).oauthError = payload?.error ?? '';
    throw error;
  }
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? '',
    expiresAt: Date.now() + (payload.expires_in ?? 7200) * 1000,
    idToken: payload.id_token ?? '',
  };
}

export function exchangeCode(code: string, verifier: string): Promise<TokenSet> {
  return tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: pcoRedirectUri(), code_verifier: verifier });
}

/** Revokes a token; never throws (Planning Center answers 200 even for unknown tokens). */
export async function revokeToken(token: string, hint: 'access_token' | 'refresh_token'): Promise<void> {
  if (!token) return;
  await fetch(`${pcoBaseUrl()}/oauth/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': pcoUserAgent() },
    body: JSON.stringify({ token, token_type_hint: hint, client_id: pcoClientId(), client_secret: pcoClientSecret() }),
  }).catch(() => undefined);
}

export interface PcoIdentity {
  personId: string;
  name: string;
  email: string;
  organizationId: string;
  organizationName: string;
}

/** OpenID Connect userinfo for a person's own access token (sign in / link). */
export async function userInfo(accessToken: string): Promise<PcoIdentity> {
  const response = await fetch(`${pcoBaseUrl()}/oauth/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'User-Agent': pcoUserAgent() },
  });
  if (!response.ok) throw new PcoError('Could not read your Planning Center profile.', 502);
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const personId = String(body?.sub ?? '');
  if (!personId) throw new PcoError('Planning Center did not say who signed in.', 502);
  return {
    personId,
    name: String(body?.name ?? ''),
    email: String(body?.email ?? ''),
    organizationId: String(body?.organization_id ?? ''),
    organizationName: String(body?.organization_name ?? ''),
  };
}

let refreshing: Promise<PcoConnection> | null = null;

async function refreshConnection(connection: PcoConnection): Promise<PcoConnection> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const tokens = await tokenRequest({ grant_type: 'refresh_token', refresh_token: connection.refreshToken ?? '' });
      const next: PcoConnection = {
        ...connection,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken || connection.refreshToken,
        expiresAt: tokens.expiresAt,
        needsReconnect: false,
      };
      writeConnection(next);
      return next;
    } catch (error) {
      if (error instanceof PcoError && error.status === 400) {
        writeConnection({ ...connection, needsReconnect: true });
        throw new PcoError('The Planning Center connection has expired. An administrator needs to connect it again in Settings.', 409);
      }
      throw error;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function authorizationHeader(connection: PcoConnection, forceRefresh = false): Promise<string> {
  if (connection.mode === 'pat') {
    return `Basic ${Buffer.from(`${connection.appId}:${connection.secret}`).toString('base64')}`;
  }
  if (connection.needsReconnect) {
    throw new PcoError('The Planning Center connection has expired. An administrator needs to connect it again in Settings.', 409);
  }
  let current = connection;
  if (forceRefresh || (current.expiresAt ?? 0) < Date.now() + REFRESH_MARGIN_MS) current = await refreshConnection(current);
  return `Bearer ${current.accessToken}`;
}

/* ------------------------------------------------------------------------------------------ */
/* API client                                                                                  */
/* ------------------------------------------------------------------------------------------ */

export interface JsonApiResource {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
  relationships?: Record<string, { data?: { id: string; type: string } | Array<{ id: string; type: string }> | null }>;
}

export interface JsonApiDocument {
  data: JsonApiResource | JsonApiResource[];
  included?: JsonApiResource[];
  links?: { next?: string; self?: string };
  meta?: { total_count?: number; count?: number; next?: { offset?: number } };
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * One request to the Planning Center API as the church's connection. `path` is relative to the
 * API host (for example "/services/v2/service_types") or a full links.next URL from a response.
 */
export async function pcoRequest(path: string, options: { method?: string; body?: unknown; connection?: PcoConnection } = {}): Promise<JsonApiDocument> {
  const connection = options.connection ?? readConnection();
  if (!connection) throw new PcoError('Planning Center is not connected. An administrator can connect it in Settings.', 409);
  const url = /^https?:\/\//.test(path) ? path : `${pcoBaseUrl()}${path.startsWith('/') ? '' : '/'}${path}`;
  // Only ever send credentials to the Planning Center host.
  if (!url.startsWith(`${pcoBaseUrl()}/`)) throw new PcoError('Refused a request outside Planning Center.', 400);

  let refreshed = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await limiter.take();
    const current = options.connection ?? readConnection() ?? connection;
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Authorization: await authorizationHeader(current),
        Accept: 'application/json',
        'User-Agent': pcoUserAgent(),
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    limiter.observe(response.headers);

    if (response.status === 429) {
      const wait = Number(response.headers.get('retry-after') ?? '');
      await sleep(Math.min(30_000, Number.isFinite(wait) && wait > 0 ? wait * 1000 : 2000 * (attempt + 1)));
      continue;
    }
    if (response.status === 401 && current.mode === 'oauth' && !refreshed) {
      refreshed = true;
      await authorizationHeader(current, true);
      continue;
    }
    if (response.status === 401) {
      throw new PcoError(
        current.mode === 'pat'
          ? 'Planning Center did not accept the personal access token. Check the application ID and secret.'
          : 'Planning Center did not accept the connection. An administrator needs to connect it again.',
        409,
      );
    }
    if (response.status === 403) throw new PcoError('The Planning Center account does not have permission for that.', 403);
    if (response.status === 404) throw new PcoError('Planning Center could not find that.', 404);
    if (response.status >= 500 && attempt < 2) {
      await sleep(1000 * (attempt + 1));
      continue;
    }
    if (!response.ok) {
      const detail = await errorDetail(response);
      throw new PcoError(detail ? `Planning Center: ${detail}` : `Planning Center answered ${response.status}.`, 502);
    }
    if (response.status === 204) return { data: [] };
    return (await response.json()) as JsonApiDocument;
  }
  throw new PcoError('Planning Center is busy (rate limited). Try again in a minute.', 503);
}

/**
 * Every page of a list endpoint (follows links.next). `included` resources from every page are
 * merged. Stops after `maxPages` so a runaway list can't hold the server.
 */
export async function pcoList(path: string, options: { maxPages?: number; perPage?: number } = {}): Promise<{ data: JsonApiResource[]; included: JsonApiResource[] }> {
  const perPage = options.perPage ?? 100;
  const first = path.includes('per_page=') ? path : `${path}${path.includes('?') ? '&' : '?'}per_page=${perPage}`;
  const data: JsonApiResource[] = [];
  const included: JsonApiResource[] = [];
  let next: string | undefined = first;
  for (let page = 0; next && page < (options.maxPages ?? 20); page += 1) {
    const document = await pcoRequest(next);
    data.push(...(Array.isArray(document.data) ? document.data : [document.data]));
    included.push(...(document.included ?? []));
    next = document.links?.next;
  }
  return { data, included };
}

/** Who and which church a connection belongs to (works for OAuth and personal access tokens). */
export async function describeConnection(connection: PcoConnection): Promise<Pick<PcoConnection, 'organizationId' | 'organizationName' | 'personId' | 'personName'>> {
  const organization = await pcoRequest('/services/v2', { connection });
  const me = await pcoRequest('/services/v2/me', { connection });
  const org = Array.isArray(organization.data) ? organization.data[0] : organization.data;
  const person = Array.isArray(me.data) ? me.data[0] : me.data;
  const attributes = person?.attributes ?? {};
  return {
    organizationId: String(org?.id ?? ''),
    organizationName: String(org?.attributes?.name ?? ''),
    personId: String(person?.id ?? ''),
    personName: String(attributes.full_name ?? attributes.name ?? [attributes.first_name, attributes.last_name].filter(Boolean).join(' ') ?? ''),
  };
}
