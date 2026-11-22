import { randomBytes, randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../config.js';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { getLiveState } from './live.js';

interface SessionRow {
  id: string;
  service_id: string;
  token: string;
  active: number;
  created_at: string;
}

interface PollRow {
  id: string;
  session_id: string;
  question: string;
  options: string;
  active: number;
  created_at: string;
  closed_at: string | null;
}

interface SubmissionRow {
  id: string;
  session_id: string;
  kind: string;
  name: string;
  contact: string;
  message: string;
  handled: number;
  created_at: string;
}

const SUBMISSION_KINDS = ['prayer', 'connect', 'question'] as const;
const submitLog = new Map<string, number[]>();

function submissionPayload(row: SubmissionRow) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    contact: row.contact,
    message: row.message,
    handled: row.handled === 1,
    createdAt: row.created_at,
  };
}

function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

const audienceSubscribers = new Map<string, Set<ServerResponse>>();

function sessionByToken(token: string): SessionRow | null {
  return (db.prepare('SELECT * FROM audience_sessions WHERE token = ? AND active = 1').get(token) as
    | SessionRow
    | undefined) ?? null;
}

function sessionForService(serviceId: string): SessionRow | null {
  return (db
    .prepare('SELECT * FROM audience_sessions WHERE service_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1')
    .get(serviceId) as SessionRow | undefined) ?? null;
}

function parseOptions(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function resultsFor(poll: PollRow): { counts: number[]; total: number } {
  const options = parseOptions(poll.options);
  const counts = options.map(() => 0);
  const rows = db.prepare('SELECT option_index, COUNT(*) AS count FROM audience_votes WHERE poll_id = ? GROUP BY option_index').all(poll.id) as Array<{
    option_index: number;
    count: number;
  }>;
  let total = 0;
  for (const row of rows) {
    const index = Number(row.option_index);
    const count = Number(row.count);
    if (index >= 0 && index < counts.length) counts[index] = count;
    total += count;
  }
  return { counts, total };
}

function pollPayload(poll: PollRow) {
  const results = resultsFor(poll);
  return {
    id: poll.id,
    question: poll.question,
    options: parseOptions(poll.options),
    active: poll.active === 1,
    createdAt: poll.created_at,
    counts: results.counts,
    total: results.total,
  };
}

function activePoll(sessionId: string): PollRow | null {
  return (db
    .prepare('SELECT * FROM audience_polls WHERE session_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1')
    .get(sessionId) as PollRow | undefined) ?? null;
}

function sessionPayload(session: SessionRow) {
  const polls = db
    .prepare('SELECT * FROM audience_polls WHERE session_id = ? ORDER BY created_at DESC')
    .all(session.id) as unknown as PollRow[];
  const latest = activePoll(session.id);
  return {
    id: session.id,
    token: session.token,
    serviceId: session.service_id,
    createdAt: session.created_at,
    url: `${config.publicUrl.replace(/\/+$/, '')}/live/${session.token}`,
    activePoll: latest ? pollPayload(latest) : null,
    polls: polls.map(pollPayload),
  };
}

function audienceState(session: SessionRow) {
  const service = db.prepare('SELECT title, service_date FROM services WHERE id = ?').get(session.service_id) as
    | { title: string; service_date: string }
    | undefined;
  const poll = activePoll(session.id);
  const live = getLiveState(session.service_id);
  return {
    serviceTitle: service?.title ?? 'Service',
    serviceDate: service?.service_date ?? '',
    live: live
      ? {
          live: live.live,
          black: live.black,
          itemTitle: live.itemTitle,
          currentText: live.currentText,
          nextText: live.nextText,
          currentLabel: live.currentLabel,
          nextLabel: live.nextLabel,
        }
      : null,
    poll: poll ? pollPayload(poll) : null,
    updatedAt: new Date().toISOString(),
  };
}

function broadcastAudience(session: SessionRow): void {
  const clients = audienceSubscribers.get(session.id);
  if (!clients) return;
  const frame = `data: ${JSON.stringify(audienceState(session))}\n\n`;
  for (const response of clients) {
    try {
      response.write(frame);
    } catch {
      clients.delete(response);
    }
  }
}

export const audienceRoutes: FastifyPluginAsync = async (app) => {
  app.post('/api/services/:id/audience-session', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const service = db.prepare('SELECT id FROM services WHERE id = ?').get(id);
    if (!service) return reply.code(404).send({ error: 'Service not found.' });
    const existing = sessionForService(id);
    if (existing) return { session: sessionPayload(existing) };
    const session: SessionRow = {
      id: randomUUID(),
      service_id: id,
      token: randomBytes(18).toString('base64url'),
      active: 1,
      created_at: new Date().toISOString(),
    };
    db.prepare(
      'INSERT INTO audience_sessions (id, service_id, token, active, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)',
    ).run(session.id, session.service_id, session.token, request.user!.id, session.created_at);
    return { session: sessionPayload(session) };
  });

  app.delete('/api/services/:id/audience-session', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    const { id } = request.params as { id: string };
    db.prepare('UPDATE audience_sessions SET active = 0 WHERE service_id = ? AND active = 1').run(id);
    return { ok: true };
  });

  app.get('/api/services/:id/audience', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = sessionForService(id);
    if (!session) return { session: null };
    return { session: sessionPayload(session) };
  });

  app.post('/api/services/:id/audience/polls', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { question?: unknown; options?: unknown };
    const session = sessionForService(id);
    if (!session) return reply.code(409).send({ error: 'Start an audience session first.' });
    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 300) : '';
    const options = Array.isArray(body.options)
      ? body.options
          .filter((option): option is string => typeof option === 'string')
          .map((option) => option.trim().slice(0, 120))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    if (!question) return reply.code(400).send({ error: 'Write a poll question.' });
    if (options.length < 2) return reply.code(400).send({ error: 'Add at least two answer choices.' });
    db.prepare('UPDATE audience_polls SET active = 0, closed_at = ? WHERE session_id = ? AND active = 1').run(
      new Date().toISOString(),
      session.id,
    );
    const poll: PollRow = {
      id: randomUUID(),
      session_id: session.id,
      question,
      options: JSON.stringify(options),
      active: 1,
      created_at: new Date().toISOString(),
      closed_at: null,
    };
    db.prepare(
      'INSERT INTO audience_polls (id, session_id, question, options, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
    ).run(poll.id, poll.session_id, poll.question, poll.options, poll.created_at);
    broadcastAudience(session);
    return reply.code(201).send({ poll: pollPayload(poll) });
  });

  app.patch('/api/services/:id/audience/polls/:pollId', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id, pollId } = request.params as { id: string; pollId: string };
    const session = sessionForService(id);
    if (!session) return reply.code(404).send({ error: 'No audience session.' });
    const body = (request.body ?? {}) as { active?: unknown };
    if (typeof body.active !== 'boolean') return reply.code(400).send({ error: 'Send active: true or false.' });
    db.prepare('UPDATE audience_polls SET active = ?, closed_at = ? WHERE id = ? AND session_id = ?').run(
      body.active ? 1 : 0,
      body.active ? null : new Date().toISOString(),
      pollId,
      session.id,
    );
    broadcastAudience(session);
    const poll = db.prepare('SELECT * FROM audience_polls WHERE id = ?').get(pollId) as PollRow | undefined;
    return { poll: poll ? pollPayload(poll) : null };
  });

  // Connection cards, prayer requests and questions from the audience.
  app.post('/api/audience/:token/submit', async (request, reply) => {
    const { token } = request.params as { token: string };
    const session = sessionByToken(token);
    if (!session) return reply.code(404).send({ error: 'This audience link is closed.' });
    const body = (request.body ?? {}) as { kind?: unknown; name?: unknown; contact?: unknown; message?: unknown };
    const kind = SUBMISSION_KINDS.find((item) => item === body.kind);
    if (!kind) return reply.code(400).send({ error: 'Choose what you are sending.' });
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const contact = typeof body.contact === 'string' ? body.contact.trim().slice(0, 150) : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
    if (!message && !(kind === 'connect' && (name || contact))) return reply.code(400).send({ error: 'Write a message first.' });
    const now = Date.now();
    const recent = (submitLog.get(request.ip) ?? []).filter((time) => now - time < 10 * 60 * 1000);
    if (recent.length >= 8) return reply.code(429).send({ error: 'Too many messages. Please try again in a few minutes.' });
    recent.push(now);
    submitLog.set(request.ip, recent);
    db.prepare(
      'INSERT INTO audience_submissions (id, session_id, kind, name, contact, message, handled, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).run(randomUUID(), session.id, kind, name, contact, message, new Date().toISOString());
    return reply.code(201).send({ ok: true });
  });

  app.get('/api/services/:id/audience/submissions', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { format } = (request.query ?? {}) as { format?: string };
    const rows = db
      .prepare(
        `SELECT s.* FROM audience_submissions s JOIN audience_sessions a ON a.id = s.session_id
         WHERE a.service_id = ? ORDER BY s.created_at DESC`,
      )
      .all(id) as unknown as SubmissionRow[];
    if (format === 'csv') {
      const lines = ['Received,Type,Name,Contact,Message,Handled'];
      for (const row of rows) {
        lines.push([row.created_at, row.kind, row.name, row.contact, row.message, row.handled ? 'yes' : 'no'].map(csvCell).join(','));
      }
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="audience-submissions.csv"');
      return lines.join('\r\n');
    }
    return { submissions: rows.map(submissionPayload) };
  });

  app.patch('/api/services/:id/audience/submissions/:submissionId', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id, submissionId } = request.params as { id: string; submissionId: string };
    const body = (request.body ?? {}) as { handled?: unknown };
    if (typeof body.handled !== 'boolean') return reply.code(400).send({ error: 'Send handled: true or false.' });
    db.prepare(
      `UPDATE audience_submissions SET handled = ? WHERE id = ? AND session_id IN (SELECT id FROM audience_sessions WHERE service_id = ?)`,
    ).run(body.handled ? 1 : 0, submissionId, id);
    return { ok: true };
  });

  app.get('/api/audience/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    const session = sessionByToken(token);
    if (!session) return reply.code(404).send({ error: 'This audience link is closed.' });
    return audienceState(session);
  });

  app.post('/api/audience/:token/vote', async (request, reply) => {
    const { token } = request.params as { token: string };
    const session = sessionByToken(token);
    if (!session) return reply.code(404).send({ error: 'This audience link is closed.' });
    const body = (request.body ?? {}) as { pollId?: unknown; optionIndex?: unknown; voterKey?: unknown };
    const pollId = typeof body.pollId === 'string' ? body.pollId : '';
    const optionIndex = typeof body.optionIndex === 'number' ? Math.floor(body.optionIndex) : -1;
    const voterKey = typeof body.voterKey === 'string' ? body.voterKey.slice(0, 80) : '';
    const poll = db.prepare('SELECT * FROM audience_polls WHERE id = ? AND session_id = ? AND active = 1').get(
      pollId,
      session.id,
    ) as PollRow | undefined;
    if (!poll) return reply.code(404).send({ error: 'That poll is closed.' });
    const options = parseOptions(poll.options);
    if (!voterKey) return reply.code(400).send({ error: 'Missing voter key.' });
    if (optionIndex < 0 || optionIndex >= options.length) return reply.code(400).send({ error: 'Choose an answer.' });
    db.prepare(
      `INSERT INTO audience_votes (id, poll_id, option_index, voter_key, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(poll_id, voter_key) DO UPDATE SET option_index = excluded.option_index`,
    ).run(randomUUID(), poll.id, optionIndex, voterKey, new Date().toISOString());
    broadcastAudience(session);
    return { poll: pollPayload(poll) };
  });

  app.get('/api/audience/:token/events', async (request, reply) => {
    const { token } = request.params as { token: string };
    const session = sessionByToken(token);
    if (!session) return reply.code(404).send({ error: 'This audience link is closed.' });
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    let clients = audienceSubscribers.get(session.id);
    if (!clients) {
      clients = new Set();
      audienceSubscribers.set(session.id, clients);
    }
    const client = reply.raw;
    clients.add(client);
    client.write(`data: ${JSON.stringify(audienceState(session))}\n\n`);
    const timer = setInterval(() => {
      try {
        client.write(`data: ${JSON.stringify(audienceState(session))}\n\n`);
      } catch {
        // Close handler removes the client.
      }
    }, 2000);
    request.raw.on('close', () => {
      clearInterval(timer);
      clients?.delete(client);
      if (clients && clients.size === 0) audienceSubscribers.delete(session.id);
    });
  });
};
