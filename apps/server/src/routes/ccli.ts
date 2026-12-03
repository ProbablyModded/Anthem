import type { FastifyPluginAsync } from 'fastify';
import { ccliReportCsv, localDate } from '@anthem/shared';
import { requireRole } from '../auth.js';
import { ccliAdapters } from '../ccli-adapters.js';
import {
  ccliConfig,
  ccliReportById,
  editCcliReport,
  listCcliReports,
  recordSongShown,
  refreshCcliReports,
  reopenCcliReport,
  saveCcliConfig,
  skipCcliReport,
  submitCcliReport,
} from '../ccli.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = (value: unknown) => (typeof value === 'string' && DATE.test(value) ? value : undefined);
const STATUSES = new Set(['waiting', 'ready', 'submitted', 'failed', 'skipped']);

function adapterList() {
  const config = ccliConfig();
  return ccliAdapters().map((adapter) => ({ id: adapter.id, label: adapter.label, sends: adapter.sends, ...adapter.status(config) }));
}

export const ccliRoutes: FastifyPluginAsync = async (app) => {
  const admin = { preHandler: requireRole('admin') };

  app.get('/api/ccli/config', admin, async () => ({ config: ccliConfig(), adapters: adapterList() }));

  app.put('/api/ccli/config', admin, async (request) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const config = saveCcliConfig({ ...ccliConfig(), ...body });
    await refreshCcliReports({ notify: false });
    return { config, adapters: adapterList() };
  });

  /** The presenter's queue of songs it showed (sent again after an offline service). */
  app.post('/api/ccli/shown', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as { events?: unknown };
    if (!Array.isArray(body.events)) return reply.code(400).send({ error: 'Send { events: [{ serviceId, songId, shownAt }] }.' });
    let recorded = 0;
    for (const entry of body.events.slice(0, 500)) {
      if (!entry || typeof entry !== 'object') continue;
      const { serviceId, songId, shownAt } = entry as Record<string, unknown>;
      if (typeof serviceId !== 'string' || typeof songId !== 'string' || serviceId.length > 80 || songId.length > 80) continue;
      if (recordSongShown(serviceId, songId, typeof shownAt === 'string' ? shownAt : undefined)) recorded += 1;
    }
    return { recorded };
  });

  app.get('/api/ccli/reports', admin, async (request) => {
    const query = request.query as Record<string, unknown>;
    await refreshCcliReports();
    const status = typeof query.status === 'string' && STATUSES.has(query.status) ? query.status : undefined;
    const reports = listCcliReports({ from: date(query.from), to: date(query.to), status });
    const config = ccliConfig();
    return {
      today: localDate(),
      config,
      adapters: adapterList(),
      reports,
      counts: {
        waiting: reports.filter((report) => report.status === 'waiting').length,
        ready: reports.filter((report) => report.status === 'ready').length,
        failed: reports.filter((report) => report.status === 'failed').length,
        submitted: reports.filter((report) => report.status === 'submitted').length,
      },
    };
  });

  /** All sent (or, with status=all, every) report in a date range as one CSV: one row per song. */
  app.get('/api/ccli/reports.csv', admin, async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const from = date(query.from) ?? `${new Date().getFullYear()}-01-01`;
    const to = date(query.to) ?? `${new Date().getFullYear()}-12-31`;
    await refreshCcliReports({ notify: false });
    const reports = listCcliReports({ from, to }).filter((report) => (query.status === 'all' ? report.status !== 'skipped' : report.status === 'submitted'));
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="anthem-ccli-report-${from}-to-${to}.csv"`);
    return ccliReportCsv(reports);
  });

  app.get('/api/ccli/reports/:id', admin, async (request, reply) => {
    const report = ccliReportById((request.params as { id: string }).id);
    if (!report) return reply.code(404).send({ error: 'Report not found.' });
    return { report };
  });

  app.put('/api/ccli/reports/:id', admin, async (request, reply) => {
    const result = editCcliReport((request.params as { id: string }).id, ((request.body ?? {}) as Record<string, unknown>).edits);
    if (result.error) return reply.code(result.report ? 409 : 404).send({ error: result.error });
    return { report: result.report };
  });

  app.post('/api/ccli/reports/:id/submit', admin, async (request, reply) => {
    const result = await submitCcliReport((request.params as { id: string }).id, request.user?.id ?? null);
    if (result.error) return reply.code(result.report ? 409 : 400).send({ error: result.error, report: result.report });
    return { report: result.report };
  });

  app.post('/api/ccli/reports/:id/skip', admin, async (request, reply) => {
    const result = skipCcliReport((request.params as { id: string }).id, request.user!.id);
    if (result.error) return reply.code(409).send({ error: result.error });
    return { report: result.report };
  });

  app.post('/api/ccli/reports/:id/reopen', admin, async (request, reply) => {
    const result = reopenCcliReport((request.params as { id: string }).id);
    if (result.error) return reply.code(404).send({ error: result.error });
    return { report: result.report };
  });
};
