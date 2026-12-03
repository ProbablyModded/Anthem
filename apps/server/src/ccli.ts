/**
 * CCLI reporting on the server: the church's settings, the songs the presenter showed, and one
 * report per service that an admin reviews and sends (see packages/shared/src/ccli.ts for the
 * rules and ccli-adapters.ts for where reports go).
 *
 * A service's report is prepared once its date has passed and becomes ready `delayDays` later.
 * Until it is sent it is rebuilt on every refresh, so a CCLI number added to a song in the library
 * shows up in the report.
 */
import { randomUUID } from 'node:crypto';
import {
  buildCcliReport,
  ccliReportDueDate,
  isPublicDomainSong,
  localDate,
  normalizeCcliNumber,
  sanitizeCcliConfig,
  sanitizeCcliEdits,
  shownSong,
  type CcliReportContent,
  type CcliReportEdits,
  type CcliReportingConfig,
  type CcliUsageEvent,
  type LiveSongState,
} from '@anthem/shared';
import { db, settings } from './db.js';
import { toSong } from './mappers.js';
import { notifyRoles } from './notify.js';
import { ccliAdapter } from './ccli-adapters.js';

export type CcliReportStatus = 'waiting' | 'ready' | 'submitted' | 'failed' | 'skipped';

export interface CcliReport {
  id: string;
  serviceId: string;
  serviceDate: string;
  serviceTitle: string;
  status: CcliReportStatus;
  dueDate: string;
  content: CcliReportContent;
  edits: CcliReportEdits;
  adapter: string;
  reference: string;
  error: string;
  submittedAt: string | null;
  submittedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

const SETTING = 'ccliReporting';

export function ccliConfig(): CcliReportingConfig {
  try {
    return sanitizeCcliConfig(JSON.parse(settings.get(SETTING, '{}')));
  } catch {
    return sanitizeCcliConfig({});
  }
}

export function saveCcliConfig(raw: unknown): CcliReportingConfig {
  const next = sanitizeCcliConfig(raw);
  settings.set(SETTING, JSON.stringify(next));
  return next;
}

/** A SongSelect file's footer names the church's license; keep it when none is set yet. */
export function rememberCcliLicenseNumber(value: string): void {
  const number = normalizeCcliNumber(value);
  const current = ccliConfig();
  if (number && !current.licenseNumber) saveCcliConfig({ ...current, licenseNumber: number });
}

// ---------- What was shown ----------

/** Records that a song was on the audience screens in a service. Returns false when either is unknown. */
export function recordSongShown(serviceId: string, songId: string, shownAt = new Date().toISOString(), source = 'presenter'): boolean {
  const service = db.prepare('SELECT title, service_date FROM services WHERE id = ?').get(serviceId) as { title: string; service_date: string } | undefined;
  const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as Record<string, unknown> | undefined;
  if (!service || !row) return false;
  const song = toSong(row);
  const at = Number.isNaN(Date.parse(shownAt)) ? new Date().toISOString() : new Date(shownAt).toISOString();
  db.prepare(
    `INSERT INTO song_shown (service_id, song_id, service_date, service_title, title, author, ccli, copyright, public_domain, first_shown_at, last_shown_at, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(service_id, song_id) DO UPDATE SET
       service_date = excluded.service_date,
       service_title = excluded.service_title,
       title = excluded.title,
       author = excluded.author,
       ccli = excluded.ccli,
       copyright = excluded.copyright,
       public_domain = excluded.public_domain,
       first_shown_at = MIN(song_shown.first_shown_at, excluded.first_shown_at),
       last_shown_at = MAX(song_shown.last_shown_at, excluded.last_shown_at)`,
  ).run(
    serviceId,
    songId,
    service.service_date,
    service.title,
    song.title,
    song.author,
    normalizeCcliNumber(song.ccli),
    song.copyright,
    isPublicDomainSong(song) ? 1 : 0,
    at,
    at,
    source.slice(0, 20),
  );
  return true;
}

const lastShown = new Map<string, string>();

/** Called with every presenter live state: records a song the first time it reaches the screens. */
export function recordFromLiveState(state: LiveSongState): void {
  const shown = shownSong(state);
  if (!shown) return;
  const key = `${shown.serviceId}\u0000${shown.songId}`;
  if (lastShown.get(shown.serviceId) === key) return;
  lastShown.set(shown.serviceId, key);
  try {
    recordSongShown(shown.serviceId, shown.songId);
  } catch (error) {
    console.warn('[anthem] Could not record a shown song for CCLI reporting:', error);
  }
}

// ---------- Reports ----------

function parse<T>(value: unknown, fallback: T): T {
  try {
    return typeof value === 'string' ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function toReport(row: Record<string, unknown>): CcliReport {
  return {
    id: String(row.id),
    serviceId: String(row.service_id),
    serviceDate: String(row.service_date),
    serviceTitle: String(row.service_title ?? ''),
    status: row.status as CcliReportStatus,
    dueDate: String(row.due_date),
    content: parse<CcliReportContent>(row.content, { licenseNumber: '', streamingLicenseNumber: '', lines: [], excluded: [] }),
    edits: sanitizeCcliEdits(parse(row.edits, {})),
    adapter: String(row.adapter ?? ''),
    reference: String(row.reference ?? ''),
    error: String(row.error ?? ''),
    submittedAt: (row.submitted_at as string | null) ?? null,
    submittedBy: (row.submitted_by as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function ccliReportById(id: string): CcliReport | null {
  const row = db.prepare('SELECT * FROM ccli_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? toReport(row) : null;
}

export function listCcliReports(options: { from?: string; to?: string; status?: string } = {}): CcliReport[] {
  const where: string[] = [];
  const values: string[] = [];
  if (options.from) { where.push('service_date >= ?'); values.push(options.from); }
  if (options.to) { where.push('service_date <= ?'); values.push(options.to); }
  if (options.status) { where.push('status = ?'); values.push(options.status); }
  const rows = db
    .prepare(`SELECT * FROM ccli_reports ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY service_date DESC, service_title COLLATE NOCASE`)
    .all(...values) as Record<string, unknown>[];
  return rows.map(toReport);
}

/** The songs of one service: what the presenter showed, plus what was planned (published). */
function usageEvents(serviceId: string): CcliUsageEvent[] {
  const songNow = db.prepare('SELECT * FROM songs WHERE id = ?');
  const current = (songId: string) => {
    const row = songNow.get(songId) as Record<string, unknown> | undefined;
    return row ? toSong(row) : null;
  };
  const events = new Map<string, CcliUsageEvent>();
  const shown = db.prepare('SELECT * FROM song_shown WHERE service_id = ?').all(serviceId) as Record<string, unknown>[];
  for (const row of shown) {
    const songId = String(row.song_id);
    const song = current(songId);
    events.set(songId, {
      serviceId,
      serviceDate: String(row.service_date),
      serviceTitle: String(row.service_title),
      songId,
      // The library's details now, so a CCLI number added after the service is used.
      title: song?.title || String(row.title),
      author: song?.author ?? String(row.author),
      ccli: normalizeCcliNumber(song?.ccli || String(row.ccli)),
      copyright: song?.copyright ?? String(row.copyright),
      publicDomain: song ? isPublicDomainSong(song) : Number(row.public_domain) === 1,
      shown: true,
      shownAt: String(row.first_shown_at),
    });
  }
  const planned = db.prepare('SELECT * FROM song_usage WHERE service_id = ?').all(serviceId) as Record<string, unknown>[];
  for (const row of planned) {
    const songId = String(row.song_id);
    if (events.has(songId)) continue;
    const song = current(songId);
    events.set(songId, {
      serviceId,
      serviceDate: String(row.service_date),
      serviceTitle: String(row.service_title),
      songId,
      title: song?.title || String(row.title),
      author: song?.author ?? String(row.author),
      ccli: normalizeCcliNumber(song?.ccli || String(row.ccli)),
      copyright: song?.copyright ?? '',
      publicDomain: song ? isPublicDomainSong(song) : false,
      shown: false,
      shownAt: '',
    });
  }
  return [...events.values()];
}

function serviceInfo(serviceId: string): { serviceDate: string; serviceTitle: string } | null {
  const service = db.prepare('SELECT title, service_date FROM services WHERE id = ?').get(serviceId) as { title: string; service_date: string } | undefined;
  if (service) return { serviceDate: service.service_date, serviceTitle: service.title };
  const stored = db
    .prepare('SELECT service_date, service_title FROM song_shown WHERE service_id = ? UNION ALL SELECT service_date, service_title FROM song_usage WHERE service_id = ? LIMIT 1')
    .get(serviceId, serviceId) as { service_date: string; service_title: string } | undefined;
  return stored ? { serviceDate: stored.service_date, serviceTitle: stored.service_title } : null;
}

/** Builds (or rebuilds) one service's report. Sent and skipped reports are left alone. */
export function prepareCcliReport(serviceId: string, today = localDate(), config = ccliConfig()): { report: CcliReport | null; becameReady: boolean } {
  const info = serviceInfo(serviceId);
  if (!info) return { report: null, becameReady: false };
  const existingRow = db.prepare('SELECT * FROM ccli_reports WHERE service_id = ?').get(serviceId) as Record<string, unknown> | undefined;
  const existing = existingRow ? toReport(existingRow) : null;
  if (existing && (existing.status === 'submitted' || existing.status === 'skipped')) return { report: existing, becameReady: false };
  const events = usageEvents(serviceId);
  if (!events.length) return { report: existing, becameReady: false };
  const edits = existing?.edits ?? { excludedSongIds: [], counts: {} };
  const content = buildCcliReport(events, config, edits);
  const dueDate = ccliReportDueDate(info.serviceDate, config.delayDays);
  const now = new Date().toISOString();
  let status: CcliReportStatus = today >= dueDate ? 'ready' : 'waiting';
  if (existing?.status === 'failed' && status === 'ready') status = 'failed';
  // Nothing CCLI needs (only public-domain or unnumbered songs) is closed without bothering anyone.
  const nothingToReport = content.lines.length === 0 && status === 'ready' && !existing;
  if (nothingToReport) status = 'skipped';
  if (existing) {
    db.prepare('UPDATE ccli_reports SET service_date = ?, service_title = ?, status = ?, due_date = ?, content = ?, updated_at = ? WHERE id = ?').run(
      info.serviceDate,
      info.serviceTitle,
      status,
      dueDate,
      JSON.stringify(content),
      now,
      existing.id,
    );
  } else {
    db.prepare(
      `INSERT INTO ccli_reports (id, service_id, service_date, service_title, status, due_date, content, edits, adapter, reference, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '{}', '', ?, ?, ?)`,
    ).run(randomUUID(), serviceId, info.serviceDate, info.serviceTitle, status, dueDate, JSON.stringify(content), nothingToReport ? 'Nothing to report' : '', now, now);
  }
  const report = toReport(db.prepare('SELECT * FROM ccli_reports WHERE service_id = ?').get(serviceId) as Record<string, unknown>);
  return { report, becameReady: status === 'ready' && existing?.status !== 'ready' };
}

/**
 * Prepares reports for every past service that used songs, and sends the ready ones when the
 * church turned on automatic sending and the adapter can send. Run hourly and before listing.
 */
export async function refreshCcliReports(options: { today?: string; notify?: boolean } = {}): Promise<{ prepared: number; ready: number; sent: number }> {
  const config = ccliConfig();
  if (!config.enabled) return { prepared: 0, ready: 0, sent: 0 };
  const today = options.today ?? localDate();
  const services = db
    .prepare(
      `SELECT service_id FROM song_shown WHERE service_date <= ?
       UNION SELECT service_id FROM song_usage WHERE service_date <= ?`,
    )
    .all(today, today) as Array<{ service_id: string }>;
  let prepared = 0;
  let ready = 0;
  let sent = 0;
  const newlyReady: CcliReport[] = [];
  for (const { service_id: serviceId } of services) {
    const { report, becameReady } = prepareCcliReport(serviceId, today, config);
    if (!report) continue;
    prepared += 1;
    if (report.status === 'ready') ready += 1;
    if (becameReady) newlyReady.push(report);
  }
  const adapter = ccliAdapter(config.adapter);
  if (config.autoSubmit && adapter.sends && adapter.status(config).available) {
    for (const report of listCcliReports({ status: 'ready' })) {
      const result = await submitCcliReport(report.id, null);
      if (result.report?.status === 'submitted') sent += 1;
    }
  } else if (newlyReady.length && options.notify !== false) {
    const names = newlyReady.slice(0, 3).map((report) => `${report.serviceTitle} (${report.serviceDate})`).join(', ');
    notifyRoles(['admin'], `CCLI report${newlyReady.length === 1 ? '' : 's'} ready to review: ${names}${newlyReady.length > 3 ? ` and ${newlyReady.length - 3} more` : ''}.`, {
      kind: 'ccli',
      link: '/settings#ccli',
    });
  }
  return { prepared, ready, sent };
}

/** Saves an admin's changes (songs left out, copy counts) and rebuilds the report. */
export function editCcliReport(id: string, rawEdits: unknown): { report?: CcliReport; error?: string } {
  const report = ccliReportById(id);
  if (!report) return { error: 'Report not found.' };
  if (report.status === 'submitted') return { report, error: 'This report was already sent. Reopen it to change it.' };
  db.prepare('UPDATE ccli_reports SET edits = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(sanitizeCcliEdits(rawEdits)), new Date().toISOString(), id);
  if (report.status === 'skipped') db.prepare("UPDATE ccli_reports SET status = 'waiting' WHERE id = ?").run(id);
  return { report: prepareCcliReport(report.serviceId).report ?? undefined };
}

/** Sends a report through the church's adapter (for the manual adapter: marks it reported). */
export async function submitCcliReport(id: string, userId: string | null): Promise<{ report?: CcliReport; error?: string }> {
  const config = ccliConfig();
  let report = ccliReportById(id);
  if (!report) return { error: 'Report not found.' };
  if (report.status === 'submitted') return { report };
  if (report.status !== 'skipped') report = prepareCcliReport(report.serviceId, '9999-12-31', config).report ?? report;
  if (!config.licenseNumber) return { error: 'Add your church’s CCLI license number in the CCLI reporting settings first.' };
  if (report.content.lines.length === 0) return { error: 'This report has no songs to send. Skip it instead.' };
  const adapter = ccliAdapter(config.adapter);
  const status = adapter.status(config);
  if (!status.available) return { error: status.message };
  const now = new Date().toISOString();
  let result;
  try {
    result = await adapter.submit(
      { reportId: report.id, serviceId: report.serviceId, serviceDate: report.serviceDate, serviceTitle: report.serviceTitle, content: report.content },
      config,
    );
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : 'The report could not be sent.' };
  }
  if (result.ok) {
    db.prepare("UPDATE ccli_reports SET status = 'submitted', adapter = ?, reference = ?, error = '', submitted_at = ?, submitted_by = ?, updated_at = ? WHERE id = ?").run(
      adapter.id,
      (result.reference ?? '').slice(0, 500),
      now,
      userId,
      now,
      id,
    );
  } else {
    db.prepare("UPDATE ccli_reports SET status = 'failed', adapter = ?, error = ?, updated_at = ? WHERE id = ?").run(adapter.id, (result.error ?? 'Failed.').slice(0, 1000), now, id);
  }
  return { report: ccliReportById(id) ?? undefined, ...(result.ok ? {} : { error: result.error ?? 'The report could not be sent.' }) };
}

export function skipCcliReport(id: string, userId: string): { report?: CcliReport; error?: string } {
  const report = ccliReportById(id);
  if (!report) return { error: 'Report not found.' };
  if (report.status === 'submitted') return { error: 'This report was already sent.' };
  const now = new Date().toISOString();
  db.prepare("UPDATE ccli_reports SET status = 'skipped', reference = 'Skipped', submitted_by = ?, updated_at = ? WHERE id = ?").run(userId, now, id);
  return { report: ccliReportById(id) ?? undefined };
}

/** Puts a sent or skipped report back for review (e.g. it was marked reported by mistake). */
export function reopenCcliReport(id: string): { report?: CcliReport; error?: string } {
  const report = ccliReportById(id);
  if (!report) return { error: 'Report not found.' };
  db.prepare("UPDATE ccli_reports SET status = 'waiting', reference = '', error = '', submitted_at = NULL, submitted_by = NULL, updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  return { report: prepareCcliReport(report.serviceId).report ?? undefined };
}

let timer: NodeJS.Timeout | null = null;

/** Hourly: prepare reports for past services and send ready ones when automatic sending is on. */
export function startCcliScheduler(): void {
  if (timer) return;
  const run = () => {
    refreshCcliReports().catch((error) => console.warn('[anthem] CCLI report refresh failed:', error));
  };
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}
