/**
 * Planning Center routes: the church-wide connection (OAuth or personal access token), linking
 * Anthem accounts to Planning Center people, Sign in with Planning Center, and importing a
 * Services plan as an Anthem service. See planning-center.ts for the client and the rules it follows.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { db, settings } from '../db.js';
import { createSession, requireAuth, requireRole, setSessionCookie } from '../auth.js';
import { toService } from '../mappers.js';
import {
  PcoError,
  authorizeUrl,
  credentialsFromEnvironment,
  describeConnection,
  exchangeCode,
  oauthConfigured,
  pcoList,
  pcoRedirectUri,
  pcoRequest,
  readConnection,
  revokeToken,
  takeState,
  userInfo,
  writeConnection,
  type PcoConnection,
} from '../planning-center.js';
import {
  buildImportSteps,
  parsePlan,
  parsePlanItems,
  parseTeamMembers,
  planDate,
  planTitle,
  type LibrarySong,
} from '../planning-center-import.js';

const publicBase = () => config.publicUrl.replace(/\/+$/, '');
const idPattern = /^\d{1,20}$/;

function loginEnabled(): boolean {
  return settings.get('pcoLoginEnabled', 'false') === 'true';
}

function sendError(reply: FastifyReply, error: unknown, fallback: string) {
  if (error instanceof PcoError) return reply.code(error.status).send({ error: error.message });
  return reply.code(502).send({ error: error instanceof Error && error.message ? error.message : fallback });
}

/** A page that moves on with a same-site navigation, so the strict session cookie is sent. */
function continueTo(reply: FastifyReply, path: string) {
  const target = JSON.stringify(path);
  return reply
    .type('text/html; charset=utf-8')
    .header('Cache-Control', 'no-store')
    .send(`<!doctype html><meta charset="utf-8"><title>Anthem</title><meta http-equiv="refresh" content="0;url=${path.replace(/"/g, '&quot;')}"><script>location.replace(${target})</script>`);
}

function serviceForPlan(planId: string): { id: string; title: string } | null {
  const rows = db.prepare("SELECT id, title, meta FROM services WHERE meta LIKE ?").all(`%"planId":"${planId}"%`) as Array<{ id: string; title: string; meta: string }>;
  for (const row of rows) {
    try {
      const meta = JSON.parse(row.meta) as { planningCenter?: { planId?: string } };
      if (meta.planningCenter?.planId === planId) return { id: row.id, title: row.title };
    } catch {
      // Ignore unreadable meta.
    }
  }
  return null;
}

/** Calls Anthem's own API as the signed-in user, so imports reuse every rule the editor follows. */
async function asUser(app: Parameters<FastifyPluginAsync>[0], request: FastifyRequest, method: 'POST' | 'PATCH', url: string, payload: unknown) {
  const response = await app.inject({
    method,
    url,
    payload: payload as Record<string, unknown>,
    headers: {
      ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
      ...(request.headers.cookie ? { cookie: request.headers.cookie } : {}),
    },
  });
  const body = response.json() as Record<string, any>;
  if (response.statusCode >= 400) throw new PcoError(String(body?.error ?? 'Anthem could not save the import.'), response.statusCode);
  return body;
}

export const planningCenterRoutes: FastifyPluginAsync = async (app) => {
  /* ---------------------------------------------------------------------------------------- */
  /* Connection                                                                                */
  /* ---------------------------------------------------------------------------------------- */

  app.get('/api/planning-center/status', { preHandler: requireAuth }, async (request) => {
    const connection = readConnection();
    const row = db.prepare('SELECT pco_person_id FROM users WHERE id = ?').get(request.user!.id) as { pco_person_id?: string } | undefined;
    return {
      oauthConfigured: oauthConfigured(),
      fromEnvironment: credentialsFromEnvironment(),
      redirectUri: pcoRedirectUri(),
      connected: Boolean(connection),
      mode: connection?.mode ?? null,
      organizationName: connection?.organizationName ?? '',
      personName: connection?.personName ?? '',
      connectedAt: connection?.connectedAt ?? '',
      needsReconnect: Boolean(connection?.needsReconnect),
      loginEnabled: loginEnabled(),
      linked: Boolean(row?.pco_person_id),
    };
  });

  /** Public: whether the sign-in page shows "Sign in with Planning Center". */
  app.get('/api/planning-center/login-options', async () => ({
    enabled: loginEnabled() && oauthConfigured() && Boolean(readConnection()?.organizationId),
  }));

  app.put('/api/planning-center/config', { preHandler: requireRole('admin') }, async (request) => {
    const body = (request.body ?? {}) as { clientId?: unknown; clientSecret?: unknown; loginEnabled?: unknown };
    if (typeof body.clientId === 'string') settings.set('pcoClientId', body.clientId.trim().slice(0, 300));
    if (typeof body.clientSecret === 'string' && body.clientSecret.trim()) settings.set('pcoClientSecret', body.clientSecret.trim().slice(0, 300));
    if (typeof body.loginEnabled === 'boolean') settings.set('pcoLoginEnabled', body.loginEnabled ? 'true' : 'false');
    return { oauthConfigured: oauthConfigured(), redirectUri: pcoRedirectUri(), loginEnabled: loginEnabled() };
  });

  /** Connects with a personal access token (application ID + secret). */
  app.post('/api/planning-center/connect/token', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as { appId?: unknown; secret?: unknown };
    const appId = typeof body.appId === 'string' ? body.appId.trim() : '';
    const secret = typeof body.secret === 'string' ? body.secret.trim() : '';
    if (!appId || !secret) return reply.code(400).send({ error: 'Enter the application ID and secret of a Planning Center personal access token.' });
    const draft: PcoConnection = { mode: 'pat', appId, secret, organizationId: '', organizationName: '', personId: '', personName: '', connectedAt: new Date().toISOString() };
    try {
      const identity = await describeConnection(draft);
      writeConnection({ ...draft, ...identity });
      return { ok: true, organizationName: identity.organizationName, personName: identity.personName };
    } catch (error) {
      return sendError(reply, error, 'Could not reach Planning Center.');
    }
  });

  /** Starts the OAuth connection: the browser goes to the returned URL. */
  app.get('/api/planning-center/connect', { preHandler: requireRole('admin') }, async (_request, reply) => {
    if (!oauthConfigured()) {
      return reply.code(400).send({ error: 'Save the Planning Center OAuth client ID and secret first (or set PCO_CLIENT_ID and PCO_CLIENT_SECRET).' });
    }
    return { url: authorizeUrl('connect') };
  });

  app.post('/api/planning-center/disconnect', { preHandler: requireRole('admin') }, async () => {
    const connection = readConnection();
    if (connection?.mode === 'oauth') await revokeToken(connection.refreshToken ?? '', 'refresh_token');
    writeConnection(null);
    return { ok: true };
  });

  /** The single OAuth redirect URI for connecting, linking and signing in. */
  app.get('/api/planning-center/callback', async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };
    const pending = query.state ? takeState(query.state) : null;
    if (!pending) return reply.code(400).send({ error: 'That Planning Center sign-in has expired or was already used. Start again from Anthem.' });
    const back = pending.purpose === 'login' ? '/login' : '/settings';
    if (query.error || !query.code) return reply.redirect(`${publicBase()}${back}?pco=denied`);

    try {
      const tokens = await exchangeCode(query.code, pending.verifier);

      if (pending.purpose === 'connect') {
        const draft: PcoConnection = {
          mode: 'oauth',
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresAt: tokens.expiresAt,
          organizationId: '',
          organizationName: '',
          personId: '',
          personName: '',
          connectedAt: new Date().toISOString(),
        };
        const identity = await describeConnection(draft);
        const previous = readConnection();
        if (previous?.mode === 'oauth' && previous.refreshToken !== tokens.refreshToken) await revokeToken(previous.refreshToken ?? '', 'refresh_token');
        writeConnection({ ...draft, ...identity });
        return reply.redirect(`${publicBase()}/settings?pco=connected`);
      }

      // Linking and signing in only need to know who the person is: the tokens are given back.
      const identity = await userInfo(tokens.accessToken);
      await revokeToken(tokens.refreshToken || tokens.accessToken, tokens.refreshToken ? 'refresh_token' : 'access_token');
      const church = readConnection();
      if (church?.organizationId && identity.organizationId && church.organizationId !== identity.organizationId) {
        return reply.redirect(`${publicBase()}${back}?pco=wrong-church`);
      }

      if (pending.purpose === 'link') {
        if (!pending.userId) return reply.redirect(`${publicBase()}/settings?pco=failed`);
        const taken = db.prepare('SELECT id FROM users WHERE pco_person_id = ? AND id <> ?').get(identity.personId, pending.userId);
        if (taken) return reply.redirect(`${publicBase()}/settings?pco=already-linked`);
        db.prepare('UPDATE users SET pco_person_id = ? WHERE id = ?').run(identity.personId, pending.userId);
        return reply.redirect(`${publicBase()}/settings?pco=linked`);
      }

      // Sign in: only for a church connection in the same organization, and only linked accounts.
      if (!loginEnabled() || !church?.organizationId || !identity.organizationId) {
        return reply.redirect(`${publicBase()}/login?pco=unavailable`);
      }
      const user = db.prepare('SELECT id FROM users WHERE pco_person_id = ?').get(identity.personId) as { id: string } | undefined;
      if (!user) return reply.redirect(`${publicBase()}/login?pco=unlinked`);
      const session = createSession(user.id, { remember: pending.remember !== false });
      setSessionCookie(reply, session.token, session.expiresAt, session.remember);
      return continueTo(reply, '/');
    } catch (error) {
      request.log.warn({ err: error }, 'planning center callback');
      return reply.redirect(`${publicBase()}${back}?pco=failed`);
    }
  });

  /* ---------------------------------------------------------------------------------------- */
  /* People: linking Anthem accounts and signing in                                            */
  /* ---------------------------------------------------------------------------------------- */

  app.get('/api/planning-center/login', async (request, reply) => {
    if (!loginEnabled() || !oauthConfigured() || !readConnection()?.organizationId) {
      return reply.redirect(`${publicBase()}/login?pco=unavailable`);
    }
    const remember = (request.query as { remember?: string }).remember !== 'false';
    return reply.redirect(authorizeUrl('login', { remember }));
  });

  app.post('/api/planning-center/link', { preHandler: requireAuth }, async (request, reply) => {
    if (!oauthConfigured()) return reply.code(400).send({ error: 'An administrator needs to set up the Planning Center OAuth app first.' });
    return { url: authorizeUrl('link', { userId: request.user!.id }) };
  });

  app.post('/api/planning-center/unlink', { preHandler: requireAuth }, async (request) => {
    db.prepare("UPDATE users SET pco_person_id = '' WHERE id = ?").run(request.user!.id);
    return { ok: true };
  });

  /** Administrators: who is linked, and (with the People scope) suggested matches by email. */
  app.get('/api/planning-center/people', { preHandler: requireRole('admin') }, async (request, reply) => {
    const users = db.prepare('SELECT id, name, email, role, pco_person_id FROM users ORDER BY name COLLATE NOCASE').all() as Array<Record<string, string>>;
    const suggest = (request.query as { suggest?: string }).suggest === 'true';
    const suggestions: Record<string, { personId: string; name: string }> = {};
    if (suggest) {
      try {
        for (const user of users.filter((entry) => !entry.pco_person_id).slice(0, 50)) {
          const found = await pcoRequest(`/people/v2/people?where[search_name_or_email]=${encodeURIComponent(user.email)}&per_page=2`);
          const people = Array.isArray(found.data) ? found.data : [found.data];
          // Only a single, unambiguous match is suggested; an administrator still confirms it.
          if (people.length === 1 && people[0]) {
            suggestions[user.id] = { personId: people[0].id, name: String(people[0].attributes.name ?? '') };
          }
        }
      } catch (error) {
        return sendError(reply, error, 'Could not search Planning Center People.');
      }
    }
    return {
      users: users.map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        personId: user.pco_person_id || '',
        suggestion: suggestions[user.id] ?? null,
      })),
    };
  });

  app.put('/api/planning-center/people/:userId', { preHandler: requireRole('admin') }, async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const body = (request.body ?? {}) as { personId?: unknown };
    const personId = typeof body.personId === 'string' ? body.personId.trim() : '';
    if (personId && !idPattern.test(personId)) return reply.code(400).send({ error: 'A Planning Center person ID is a number.' });
    if (personId) {
      const taken = db.prepare('SELECT id FROM users WHERE pco_person_id = ? AND id <> ?').get(personId, userId);
      if (taken) return reply.code(409).send({ error: 'Another Anthem account is already linked to that person.' });
    }
    const result = db.prepare('UPDATE users SET pco_person_id = ? WHERE id = ?').run(personId, userId);
    if (Number(result.changes) === 0) return reply.code(404).send({ error: 'User not found.' });
    return { ok: true, personId };
  });

  /* ---------------------------------------------------------------------------------------- */
  /* Services: browsing plans and importing them                                               */
  /* ---------------------------------------------------------------------------------------- */

  app.get('/api/planning-center/service-types', { preHandler: requireRole('admin', 'editor') }, async (_request, reply) => {
    try {
      const { data } = await pcoList('/services/v2/service_types?order=sequence');
      return { serviceTypes: data.map((type) => ({ id: type.id, name: String(type.attributes.name ?? '') })) };
    } catch (error) {
      return sendError(reply, error, 'Could not load Planning Center service types.');
    }
  });

  app.get('/api/planning-center/service-types/:typeId/plans', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { typeId } = request.params as { typeId: string };
    if (!idPattern.test(typeId)) return reply.code(400).send({ error: 'Unknown service type.' });
    const filter = (request.query as { filter?: string }).filter === 'past' ? 'past' : 'future';
    try {
      const order = filter === 'past' ? '-sort_date' : 'sort_date';
      const document = await pcoRequest(`/services/v2/service_types/${typeId}/plans?filter=${filter}&order=${order}&per_page=25`);
      const plans = (Array.isArray(document.data) ? document.data : [document.data]).map(parsePlan);
      return {
        plans: plans.map((plan) => ({ ...plan, imported: serviceForPlan(plan.id) })),
      };
    } catch (error) {
      return sendError(reply, error, 'Could not load Planning Center plans.');
    }
  });

  async function loadPlan(typeId: string, planId: string) {
    const [planDocument, items, team] = await Promise.all([
      pcoRequest(`/services/v2/service_types/${typeId}/plans/${planId}`),
      pcoList(`/services/v2/service_types/${typeId}/plans/${planId}/items?include=song,arrangement`),
      pcoList(`/services/v2/service_types/${typeId}/plans/${planId}/team_members`).catch(() => ({ data: [], included: [] })),
    ]);
    const plan = parsePlan(Array.isArray(planDocument.data) ? planDocument.data[0]! : planDocument.data);
    return { plan, items: parsePlanItems(items.data, items.included), team: parseTeamMembers(team.data) };
  }

  function library(): LibrarySong[] {
    return db.prepare('SELECT id, title, author, ccli FROM songs').all() as unknown as LibrarySong[];
  }

  function importOptions(body: Record<string, unknown>) {
    return { createMissingSongs: body.createMissingSongs === true, songsOnly: body.songsOnly === true };
  }

  /** What an import would do, without changing anything. */
  app.post('/api/planning-center/service-types/:typeId/plans/:planId/preview', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { typeId, planId } = request.params as { typeId: string; planId: string };
    if (!idPattern.test(typeId) || !idPattern.test(planId)) return reply.code(400).send({ error: 'Unknown plan.' });
    try {
      const { plan, items, team } = await loadPlan(typeId, planId);
      const steps = buildImportSteps(items, library(), importOptions((request.body ?? {}) as Record<string, unknown>));
      return {
        plan,
        team,
        imported: serviceForPlan(planId),
        steps: steps.map(({ createSong, ...step }) => ({ ...step, createSong: createSong ? { title: createSong.title, sections: createSong.sections.length } : null })),
      };
    } catch (error) {
      return sendError(reply, error, 'Could not load the Planning Center plan.');
    }
  });

  app.post('/api/planning-center/service-types/:typeId/plans/:planId/import', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { typeId, planId } = request.params as { typeId: string; planId: string };
    if (!idPattern.test(typeId) || !idPattern.test(planId)) return reply.code(400).send({ error: 'Unknown plan.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const existing = serviceForPlan(planId);
    if (existing && body.force !== true) {
      return reply.code(409).send({ error: `This plan was already imported as “${existing.title}”.`, service: existing });
    }
    try {
      const { plan, items, team } = await loadPlan(typeId, planId);
      const steps = buildImportSteps(items, library(), importOptions(body));
      const typeName = typeof body.serviceTypeName === 'string' ? body.serviceTypeName.slice(0, 200) : '';

      const created = await asUser(app, request, 'POST', '/api/services', {
        title: planTitle(plan, typeName),
        serviceDate: planDate(plan),
        ...(typeof body.serviceTime === 'string' ? { serviceTime: body.serviceTime } : {}),
      });
      const serviceId = String(created.service.id);
      const link = {
        serviceTypeId: typeId,
        planId,
        serviceTypeName: typeName,
        importedAt: new Date().toISOString(),
        team,
      };
      const row = db.prepare('SELECT meta FROM services WHERE id = ?').get(serviceId) as { meta: string };
      const meta = { ...(JSON.parse(row.meta || '{}') as Record<string, unknown>), planningCenter: link };
      db.prepare('UPDATE services SET meta = ? WHERE id = ?').run(JSON.stringify(meta), serviceId);

      let createdSongs = 0;
      for (const step of steps) {
        let songId = step.songId;
        if (step.createSong) {
          const song = await asUser(app, request, 'POST', '/api/songs', step.createSong);
          songId = String(song.song?.id ?? song.id ?? '');
          createdSongs += 1;
        }
        await asUser(app, request, 'POST', `/api/services/${serviceId}/items`, {
          type: step.type,
          section: step.section,
          title: step.title,
          notes: step.notes,
          meta: step.meta,
          ...(step.type === 'song' && songId ? { sourceId: songId } : {}),
        });
      }

      const service = db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) as Record<string, unknown>;
      return reply.code(201).send({
        service: toService(service),
        summary: {
          items: steps.length,
          songs: steps.filter((step) => step.type === 'song').length,
          matchedByCcli: steps.filter((step) => step.match === 'ccli').length,
          matchedByTitle: steps.filter((step) => step.match === 'title').length,
          createdSongs,
          missingSongs: steps.filter((step) => step.match === 'missing').length,
        },
      });
    } catch (error) {
      return sendError(reply, error, 'The Planning Center import failed.');
    }
  });
};
