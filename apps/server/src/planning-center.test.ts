/**
 * Planning Center integration against a local stand-in for api.planningcenteronline.com (no real
 * credentials or network): the import mapping and song matching, the rate limiter, connecting with
 * a personal access token and with OAuth (PKCE, refresh), browsing and importing a plan, linking
 * accounts and Sign in with Planning Center.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildImportSteps, matchLibrarySong, parsePlanItems, sectionsFromLyrics } from './planning-center-import.js';
import { startTestServer, type TestServer } from './test-support.js';

/* ------------------------------------------------------------------------------------------ */
/* Stand-in Planning Center                                                                    */
/* ------------------------------------------------------------------------------------------ */

const APP_ID = 'pat-app-id';
const SECRET = 'pat-secret';
const CLIENT_ID = 'oauth-client';
const CLIENT_SECRET = 'oauth-secret';
const ORG = { id: '4242', name: 'Grace Test Church' };

const ITEMS = {
  data: [
    { type: 'Item', id: '9001', attributes: { title: 'Pre-service loop', item_type: 'item', sequence: 1, service_position: 'pre', length: 600, description: '' }, relationships: {} },
    { type: 'Item', id: '9002', attributes: { title: 'Worship', item_type: 'header', sequence: 2, service_position: 'during', length: 0 }, relationships: {} },
    {
      type: 'Item', id: '9003', attributes: { title: 'Amazing Grace', item_type: 'song', sequence: 3, service_position: 'during', key_name: 'G', length: 240 },
      relationships: { song: { data: { type: 'Song', id: '501' } }, arrangement: { data: { type: 'Arrangement', id: '601' } } },
    },
  ],
  included: [
    // No CCLI number: matched to the seeded public-domain hymn by title.
    { type: 'Song', id: '501', attributes: { title: 'Amazing Grace', author: 'John Newton', ccli_number: null, copyright: 'Public Domain' } },
    { type: 'Arrangement', id: '601', attributes: { name: 'Default', lyrics: '', sequence: ['V1', 'V2'], bpm: 72 } },
  ],
  links: { next: '' },
};

const ITEMS_PAGE_2 = {
  data: [
    {
      type: 'Item', id: '9004', attributes: { title: 'Brand New Song', item_type: 'song', sequence: 4, service_position: 'during', key_name: 'D' },
      relationships: { song: { data: { type: 'Song', id: '502' } }, arrangement: { data: { type: 'Arrangement', id: '602' } } },
    },
    {
      type: 'Item', id: '9005', attributes: { title: 'Unknown Song', item_type: 'song', sequence: 5, service_position: 'during' },
      relationships: { song: { data: { type: 'Song', id: '503' } }, arrangement: { data: null } },
    },
    { type: 'Item', id: '9006', attributes: { title: 'Benediction', item_type: 'item', sequence: 6, service_position: 'post', description: 'Pastor Sam' }, relationships: {} },
  ],
  included: [
    { type: 'Song', id: '502', attributes: { title: 'Brand New Song', author: 'Test Writer', ccli_number: 7654321, copyright: '2026 Test Music' } },
    { type: 'Arrangement', id: '602', attributes: { name: 'Default', lyrics: 'Verse 1\nLine one of the verse\nLine two of the verse\n\nChorus\nSing the chorus here', sequence: ['V1', 'C'], bpm: 120 } },
    { type: 'Song', id: '503', attributes: { title: 'Unknown Song', author: 'Nobody', ccli_number: 1111111, copyright: '' } },
  ],
  links: {},
};

let mock: Server;
let mockBase = '';
const hits: string[] = [];
const tokenGrants: Array<Record<string, string>> = [];
let rateLimitedOnce = false;
let accessTokenCounter = 0;
let tokenLifetime = 7200;
let userinfo: Record<string, string> = { sub: '777', name: 'Test Leader', email: 'leader@example.org', organization_id: ORG.id, organization_name: ORG.name };
const validBearer = new Set<string>();

function readBody(req: IncomingMessage): Promise<Record<string, string>> {
  return new Promise((done) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      try {
        done(raw ? JSON.parse(raw) : {});
      } catch {
        done(Object.fromEntries(new URLSearchParams(raw)));
      }
    });
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Unit tests                                                                                  */
/* ------------------------------------------------------------------------------------------ */

describe('Planning Center import mapping', () => {
  const library = [
    { id: 'song-ccli', title: 'Different Title', author: 'X', ccli: '7654321' },
    { id: 'song-title', title: 'Amazing Grace!', author: 'John Newton', ccli: '' },
    { id: 'song-other', title: 'Amazing Grace', author: 'Someone Else', ccli: '' },
  ];

  it('matches by CCLI number first, then by title with the author breaking ties', () => {
    assert.deepEqual(matchLibrarySong({ id: '1', title: 'Whatever', author: '', ccli: '07654321', copyright: '' }, library), { songId: 'song-ccli', by: 'ccli' });
    assert.deepEqual(matchLibrarySong({ id: '2', title: 'amazing grace', author: 'John Newton', ccli: '', copyright: '' }, library), { songId: 'song-title', by: 'title' });
    assert.equal(matchLibrarySong({ id: '3', title: 'Not There', author: '', ccli: '', copyright: '' }, library), null);
  });

  it('does not match a title whose library song has a different CCLI number', () => {
    const lib = [{ id: 'a', title: 'Holy', author: '', ccli: '111' }];
    assert.equal(matchLibrarySong({ id: '1', title: 'Holy', author: '', ccli: '222', copyright: '' }, lib), null);
  });

  it('maps a plan into sections, songs, created songs and notes', () => {
    const items = parsePlanItems([...ITEMS.data, ...ITEMS_PAGE_2.data] as never, [...ITEMS.included, ...ITEMS_PAGE_2.included] as never);
    assert.deepEqual(items.map((item) => item.id), ['9001', '9002', '9003', '9004', '9005', '9006']);
    const steps = buildImportSteps(items, [{ id: 'grace', title: 'Amazing Grace', author: 'John Newton', ccli: '' }], { createMissingSongs: true });
    assert.deepEqual(steps.map((step) => [step.section, step.type, step.match]), [
      ['pre', 'note', null],
      ['service', 'note', null],
      ['service', 'song', 'title'],
      ['service', 'song', 'created'],
      ['service', 'note', 'missing'],
      ['post', 'note', null],
    ]);
    assert.equal(steps[2]!.songId, 'grace');
    assert.equal(steps[3]!.createSong?.ccli, '7654321');
    assert.ok(steps[3]!.createSong!.sections.length >= 2);
    assert.match(steps[4]!.notes, /CCLI 1111111/);
    assert.equal((steps[2]!.meta.planningCenter as Record<string, unknown>).key, 'G');
    // Without "create missing songs", a song with lyrics is still only a note.
    assert.equal(buildImportSteps(items, [], {})[3]!.match, 'missing');
    assert.equal(buildImportSteps(items, [], { songsOnly: true }).length, 3);
  });

  it('turns arrangement lyrics into labelled sections', () => {
    const sections = sectionsFromLyrics('Verse 1\nA\nB\n\nChorus\nC');
    assert.deepEqual(sections.map((section) => section.label.toLowerCase()), ['verse 1', 'chorus']);
    assert.deepEqual(sectionsFromLyrics('   '), []);
  });
});

describe('Planning Center rate limiter', () => {
  it('waits when the window is full and learns the limit from headers', async () => {
    process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'anthem-pco-unit-'));
    const { RateLimiter } = await import('./planning-center.js');
    let now = 0;
    const waits: number[] = [];
    const limiter = new RateLimiter({ limit: 4, periodMs: 1000, now: () => now, sleep: async (ms) => { waits.push(ms); now += ms; } });
    for (let index = 0; index < 3; index += 1) await limiter.take(); // budget is limit - 2 = 2, so the 3rd waits
    assert.equal(waits.length, 1);
    limiter.observe(new Headers({ 'x-pco-api-request-rate-limit': '100', 'x-pco-api-request-rate-period': '20 seconds' }));
    assert.equal(limiter.limit, 100);
    assert.equal(limiter.periodMs, 20_000);
  });
});

/* ------------------------------------------------------------------------------------------ */
/* Integration                                                                                 */
/* ------------------------------------------------------------------------------------------ */

let server: TestServer;
let token = '';

before(async () => {
  mock = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    hits.push(`${req.method} ${url.pathname}${url.search}`);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'x-pco-api-request-rate-limit': '100', 'x-pco-api-request-rate-period': '20 seconds', ...headers });
      res.end(JSON.stringify(body));
    };

    // OAuth endpoints.
    if (url.pathname === '/oauth/token') {
      const body = await readBody(req);
      tokenGrants.push(body);
      if (body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) return json(401, { error: 'invalid_client' });
      if (body.grant_type === 'authorization_code') {
        const pending = codes.get(body.code ?? '');
        if (!pending) return json(400, { error: 'invalid_grant' });
        const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url');
        if (challenge !== pending) return json(400, { error: 'invalid_grant', error_description: 'PKCE mismatch' });
      } else if (body.grant_type !== 'refresh_token' || !String(body.refresh_token).startsWith('refresh-')) {
        return json(400, { error: 'invalid_grant' });
      }
      accessTokenCounter += 1;
      const access = `access-${accessTokenCounter}`;
      validBearer.add(access);
      return json(200, { access_token: access, refresh_token: `refresh-${accessTokenCounter}`, expires_in: tokenLifetime, token_type: 'bearer' });
    }
    if (url.pathname === '/oauth/revoke') return json(200, {});
    if (url.pathname === '/oauth/userinfo') return json(200, userinfo);

    // API: personal access token or a bearer token, and always a User-Agent.
    assert.ok(String(req.headers['user-agent'] ?? '').startsWith('Anthem'), 'User-Agent is sent');
    const auth = String(req.headers.authorization ?? '');
    const basic = `Basic ${Buffer.from(`${APP_ID}:${SECRET}`).toString('base64')}`;
    if (auth !== basic && !(auth.startsWith('Bearer ') && validBearer.has(auth.slice(7)))) {
      return json(401, { errors: [{ code: '401', detail: 'Unauthorized' }] });
    }

    if (url.pathname === '/services/v2') return json(200, { data: { type: 'Organization', id: ORG.id, attributes: { name: ORG.name } } });
    if (url.pathname === '/services/v2/me') return json(200, { data: { type: 'Person', id: '777', attributes: { full_name: 'Test Leader' } } });
    if (url.pathname === '/services/v2/service_types') {
      return json(200, { data: [{ type: 'ServiceType', id: '11', attributes: { name: 'Sunday Morning' } }], links: {} });
    }
    if (url.pathname === '/services/v2/service_types/11/plans') {
      return json(200, { data: [{ type: 'Plan', id: '21', attributes: { title: 'Advent Week 1', series_title: 'Advent', dates: 'December 6, 2026', sort_date: '2026-12-06T10:30:00Z', items_count: 6 } }] });
    }
    if (url.pathname === '/services/v2/service_types/11/plans/21') {
      return json(200, { data: { type: 'Plan', id: '21', attributes: { title: 'Advent Week 1', series_title: 'Advent', dates: 'December 6, 2026', sort_date: '2026-12-06T10:30:00Z', items_count: 6 } } });
    }
    if (url.pathname === '/services/v2/service_types/11/plans/21/items') {
      assert.equal(url.searchParams.get('include'), 'song,arrangement');
      if (url.searchParams.get('offset') === '100') return json(200, ITEMS_PAGE_2);
      // The first time, answer 429 so the client has to wait Retry-After and try again.
      if (!rateLimitedOnce) {
        rateLimitedOnce = true;
        return json(429, { errors: [{ code: '429', detail: 'Rate limit exceeded' }] }, { 'retry-after': '1' });
      }
      return json(200, { ...ITEMS, links: { next: `${mockBase}/services/v2/service_types/11/plans/21/items?include=song,arrangement&per_page=100&offset=100` } });
    }
    if (url.pathname === '/services/v2/service_types/11/plans/21/team_members') {
      return json(200, { data: [{ type: 'PlanPerson', id: '31', attributes: { name: 'Pat Drummer', team_position_name: 'Drums', status: 'C' } }] });
    }
    if (url.pathname === '/people/v2/people') {
      const search = url.searchParams.get('where[search_name_or_email]') ?? '';
      return json(200, { data: search === 'admin@anthem.test' ? [{ type: 'Person', id: '777', attributes: { name: 'Test Leader' } }] : [] });
    }
    json(404, { errors: [{ code: '404', detail: 'Not Found' }] });
  });
  await new Promise<void>((done) => mock.listen(0, '127.0.0.1', () => done()));
  const address = mock.address();
  mockBase = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  server = await startTestServer({ env: { PCO_API_URL: mockBase, PCO_CLIENT_ID: '', PCO_CLIENT_SECRET: '', PCO_APP_ID: '', PCO_SECRET: '' } });
  token = await server.login();
});

after(async () => {
  await server?.stop();
  server?.cleanup();
  await new Promise<void>((done) => mock.close(() => done()));
});

/** Authorization codes the stand-in has handed out, with their PKCE challenge. */
const codes = new Map<string, string>();

/** Plays the browser's part: follow Anthem's authorize URL, "approve", and come back with a code. */
async function approve(authorizeUrl: string): Promise<Response> {
  const url = new URL(authorizeUrl);
  assert.equal(url.origin, mockBase);
  assert.equal(url.pathname, '/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const code = `code-${codes.size + 1}`;
  codes.set(code, url.searchParams.get('code_challenge') ?? '');
  const callback = new URL(url.searchParams.get('redirect_uri')!);
  callback.searchParams.set('code', code);
  callback.searchParams.set('state', url.searchParams.get('state')!);
  return fetch(callback, { redirect: 'manual' });
}

describe('Planning Center connection and import', () => {
  it('reports not connected, and refuses plan calls until connected', async () => {
    const status = await server.call('/api/planning-center/status', { token });
    assert.equal(status.status, 200);
    assert.equal(status.body.connected, false);
    assert.match(status.body.redirectUri, /\/api\/planning-center\/callback$/);
    const types = await server.call('/api/planning-center/service-types', { token });
    assert.equal(types.status, 409);
  });

  it('connects with a personal access token and rejects a wrong one', async () => {
    const wrong = await server.call('/api/planning-center/connect/token', { method: 'POST', token, body: { appId: APP_ID, secret: 'nope' } });
    assert.equal(wrong.status, 409);
    const ok = await server.call('/api/planning-center/connect/token', { method: 'POST', token, body: { appId: APP_ID, secret: SECRET } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.organizationName, ORG.name);
    const status = await server.call('/api/planning-center/status', { token });
    assert.equal(status.body.mode, 'pat');
    assert.equal(status.body.personName, 'Test Leader');
  });

  it('lists service types and plans', async () => {
    const types = await server.call('/api/planning-center/service-types', { token });
    assert.deepEqual(types.body.serviceTypes, [{ id: '11', name: 'Sunday Morning' }]);
    const plans = await server.call('/api/planning-center/service-types/11/plans', { token });
    assert.equal(plans.body.plans[0].title, 'Advent Week 1');
    assert.equal(plans.body.plans[0].imported, null);
  });

  it('imports a plan (waiting out a 429, following pages) into a new service', async () => {
    const result = await server.call('/api/planning-center/service-types/11/plans/21/import', {
      method: 'POST',
      token,
      body: { createMissingSongs: true, serviceTypeName: 'Sunday Morning' },
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.service.title, 'Advent Week 1');
    assert.equal(result.body.service.serviceDate, '2026-12-06');
    assert.equal(result.body.service.meta.planningCenter.planId, '21');
    assert.equal(result.body.service.meta.planningCenter.team[0].name, 'Pat Drummer');
    assert.deepEqual(
      { ...result.body.summary },
      { items: 6, songs: 2, matchedByCcli: 0, matchedByTitle: 1, createdSongs: 1, missingSongs: 1 },
    );
    assert.ok(hits.some((hit) => hit.includes('offset=100')), 'followed links.next');

    const detail = await server.call(`/api/services/${result.body.service.id}`, { token });
    const items = detail.body.items as Array<{ type: string; title: string; section: string; slides: unknown[]; meta: Record<string, any> }>;
    assert.deepEqual(items.map((item) => [item.section, item.type, item.title]), [
      ['pre', 'note', 'Pre-service loop'],
      ['service', 'note', 'Worship'],
      ['service', 'song', 'Amazing Grace'],
      ['service', 'song', 'Brand New Song'],
      ['service', 'note', 'Unknown Song'],
      ['post', 'note', 'Benediction'],
    ]);
    assert.ok(items[2]!.slides.length > 0, 'the library song made slides');
    assert.equal(items[3]!.meta.ccli, '7654321');
    assert.equal(items[3]!.meta.planningCenter.itemId, '9004');

    // The created song is in the library now, so the next import matches it by CCLI.
    const again = await server.call('/api/planning-center/service-types/11/plans/21/import', { method: 'POST', token, body: {} });
    assert.equal(again.status, 409);
    const preview = await server.call('/api/planning-center/service-types/11/plans/21/preview', { method: 'POST', token, body: {} });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.steps.find((step: { pcoItemId: string }) => step.pcoItemId === '9004').match, 'ccli');
    assert.equal(preview.body.imported.id, result.body.service.id);
  });

  it('connects with OAuth (PKCE), refreshes an expiring token, and disconnects', async () => {
    const noApp = await server.call('/api/planning-center/connect', { token });
    assert.equal(noApp.status, 400);
    const saved = await server.call('/api/planning-center/config', { method: 'PUT', token, body: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } });
    assert.equal(saved.body.oauthConfigured, true);

    tokenLifetime = 30; // shorter than the refresh margin, so the next API call refreshes first
    const start = await server.call('/api/planning-center/connect', { token });
    assert.equal(new URL(start.body.url).searchParams.get('scope'), 'services people');
    const callback = await approve(start.body.url);
    assert.equal(callback.status, 302);
    assert.match(callback.headers.get('location') ?? '', /\/settings\?pco=connected$/);

    const status = await server.call('/api/planning-center/status', { token });
    assert.equal(status.body.mode, 'oauth');
    assert.equal(status.body.organizationName, ORG.name);

    const before = tokenGrants.filter((grant) => grant.grant_type === 'refresh_token').length;
    tokenLifetime = 7200;
    const types = await server.call('/api/planning-center/service-types', { token });
    assert.equal(types.status, 200);
    assert.equal(tokenGrants.filter((grant) => grant.grant_type === 'refresh_token').length, before + 1);

    // A state can only be used once.
    const replay = await fetch(`${server.base}/api/planning-center/callback?code=x&state=${new URL(start.body.url).searchParams.get('state')}`, { redirect: 'manual' });
    assert.equal(replay.status, 400);
  });

  it('links accounts and signs in with Planning Center (same church only)', async () => {
    const off = await server.call('/api/planning-center/login-options');
    assert.equal(off.body.enabled, false);
    await server.call('/api/planning-center/config', { method: 'PUT', token, body: { loginEnabled: true } });
    assert.equal((await server.call('/api/planning-center/login-options')).body.enabled, true);

    // Not linked yet: sign-in is refused.
    let start = await fetch(`${server.base}/api/planning-center/login`, { redirect: 'manual' });
    let back = await approve(start.headers.get('location')!);
    assert.match(back.headers.get('location') ?? '', /\/login\?pco=unlinked$/);

    // The administrator gets a suggestion by email and confirms it.
    const people = await server.call('/api/planning-center/people?suggest=true', { token });
    const admin = people.body.users.find((user: { email: string }) => user.email === 'admin@anthem.test');
    assert.equal(admin.suggestion.personId, '777');
    const linked = await server.call(`/api/planning-center/people/${admin.id}`, { method: 'PUT', token, body: { personId: '777' } });
    assert.equal(linked.status, 200);

    start = await fetch(`${server.base}/api/planning-center/login`, { redirect: 'manual' });
    back = await approve(start.headers.get('location')!);
    assert.equal(back.status, 200);
    const cookie = (back.headers.get('set-cookie') ?? '').split(';')[0]!;
    assert.match(cookie, /^anthem_session=/);
    const me = await fetch(`${server.base}/api/auth/me`, { headers: { cookie } });
    assert.equal(((await me.json()) as { user: { email: string } }).user.email, 'admin@anthem.test');

    // Someone from another church is turned away even with the same person id.
    userinfo = { ...userinfo, organization_id: '9999' };
    start = await fetch(`${server.base}/api/planning-center/login`, { redirect: 'manual' });
    back = await approve(start.headers.get('location')!);
    assert.match(back.headers.get('location') ?? '', /\/login\?pco=wrong-church$/);
    userinfo = { ...userinfo, organization_id: ORG.id };
  });

  it('only administrators manage the connection', async () => {
    const create = await server.call('/api/users', { method: 'POST', token, body: { email: 'ed@anthem.test', name: 'Ed', role: 'editor', password: 'editor-pass-123' } });
    assert.ok(create.status === 201 || create.status === 200, JSON.stringify(create.body));
    const editor = await server.login('ed@anthem.test', 'editor-pass-123');
    assert.equal((await server.call('/api/planning-center/disconnect', { method: 'POST', token: editor })).status, 403);
    assert.equal((await server.call('/api/planning-center/service-types', { token: editor })).status, 200);
    assert.equal((await server.call('/api/planning-center/disconnect', { method: 'POST', token })).status, 200);
    assert.equal((await server.call('/api/planning-center/status', { token })).body.connected, false);
  });
});
