/**
 * CCLI copyright reporting: the church's reporting settings, the CCLI metadata kept on a song,
 * and the report built from the songs a service actually showed.
 *
 * How CCLI reporting works (checked December 2026):
 * - A church with a Church Copyright License (CCL) reports each song it reproduced, by CCLI song
 *   number, with a count per copy type: Print, Digital (projection), Record and Translate. A
 *   Streaming License adds Stream.
 * - CCLI's automatic reporting is only offered through software that CCLI has accepted as a
 *   partner; the church links its SongSelect / CCLI account inside that software and the
 *   software reports for it. CCLI has no public or self-serve reporting API, no published file
 *   upload format, and its partner program is not taking new partners.
 * - Everyone else reports by hand at https://reporting.ccli.com, one song number at a time.
 *
 * So Anthem prepares each service's report itself (what was shown, in CCLI's categories), lets an
 * admin review it, and hands it to a reporting adapter: today the manual adapter (the admin enters
 * it at reporting.ccli.com and marks it reported); a CCLI API adapter can be dropped in once CCLI
 * grants partner access.
 */

export type CcliCopyType = 'print' | 'digital' | 'record' | 'translate' | 'stream';

export const CCLI_COPY_TYPES: ReadonlyArray<{ id: CcliCopyType; label: string; hint: string }> = [
  { id: 'digital', label: 'Digital', hint: 'Lyrics projected on screens or shown on tablets' },
  { id: 'print', label: 'Print', hint: 'Printed lyrics, bulletins or song sheets' },
  { id: 'record', label: 'Record', hint: 'Audio or video recordings of the service' },
  { id: 'translate', label: 'Translate', hint: 'Lyrics translated into another language' },
  { id: 'stream', label: 'Stream', hint: 'Live streamed (needs a CCLI Streaming License)' },
];

const COPY_TYPE_IDS = new Set<string>(CCLI_COPY_TYPES.map((type) => type.id));

export type CcliAdapterId = 'manual' | 'ccli-api';

export interface CcliReportingConfig {
  /** Prepare a report for every service that shows songs. */
  enabled: boolean;
  /** The church's CCLI Church Copyright License number. */
  licenseNumber: string;
  /** The church's CCLI Streaming License number, when it has one. */
  streamingLicenseNumber: string;
  /** What each song shown in a service counts as (Digital by default). */
  copyTypes: CcliCopyType[];
  /** Days after the service before its report is ready, so late changes can still be made. */
  delayDays: number;
  /** Count the songs planned in a service when the presenter recorded none for it (for services run without Anthem's presenter). */
  countPlannedWhenNotShown: boolean;
  /** Where approved reports go. */
  adapter: CcliAdapterId;
  /** Send reports without review once they are ready (only for adapters that can send). */
  autoSubmit: boolean;
}

export const DEFAULT_CCLI_CONFIG: CcliReportingConfig = {
  enabled: true,
  licenseNumber: '',
  streamingLicenseNumber: '',
  copyTypes: ['digital'],
  delayDays: 7,
  countPlannedWhenNotShown: false,
  adapter: 'manual',
  autoSubmit: false,
};

export const CCLI_REPORTING_URL = 'https://reporting.ccli.com';

/** A CCLI song or license number: digits only (SongSelect shows "CCLI Song # 7065049"). */
export function normalizeCcliNumber(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\D/g, '').slice(0, 12);
}

function copyTypes(value: unknown, fallback: CcliCopyType[]): CcliCopyType[] {
  if (!Array.isArray(value)) return fallback;
  const types = [...new Set(value.filter((entry): entry is CcliCopyType => typeof entry === 'string' && COPY_TYPE_IDS.has(entry)))];
  return CCLI_COPY_TYPES.map((type) => type.id).filter((id) => types.includes(id));
}

export function sanitizeCcliConfig(raw: unknown): CcliReportingConfig {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const delay = typeof value.delayDays === 'number' && Number.isFinite(value.delayDays) ? Math.round(value.delayDays) : DEFAULT_CCLI_CONFIG.delayDays;
  const types = copyTypes(value.copyTypes, DEFAULT_CCLI_CONFIG.copyTypes);
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_CCLI_CONFIG.enabled,
    licenseNumber: normalizeCcliNumber(value.licenseNumber),
    streamingLicenseNumber: normalizeCcliNumber(value.streamingLicenseNumber),
    copyTypes: types.length ? types : DEFAULT_CCLI_CONFIG.copyTypes,
    delayDays: Math.min(30, Math.max(0, delay)),
    countPlannedWhenNotShown: value.countPlannedWhenNotShown === true,
    adapter: value.adapter === 'ccli-api' ? 'ccli-api' : 'manual',
    autoSubmit: value.autoSubmit === true,
  };
}

// ---------- CCLI metadata on a song ----------

/** What SongSelect (or a song file) says about a song, kept as CCLI publishes it. */
export interface CcliSongMeta {
  songNumber: string;
  title: string;
  /** Performing artist(s), when SongSelect lists them. */
  artist: string;
  /** Songwriters, in SongSelect's order. */
  writers: string[];
  /** Copyright holders / publishers ("2019 Bethel Music Publishing"). */
  copyrights: string[];
  /** Administrators ("Capitol CMG Publishing"). */
  administrators: string[];
  copyrightYear: string;
  themes: string[];
  /** CCLI lists the song as public domain (nothing to report). */
  publicDomain: boolean;
  /** Where the metadata came from: songselect (the presenter's SongSelect panel), usr, songselect-text, chordpro, propresenter. */
  importedFrom: string;
  importedAt: string;
}

const text = (value: unknown, max = 300) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function list(value: unknown, max = 20): string[] {
  const entries = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\s*[|\n]\s*/) : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of entries) {
    const item = text(entry, 200);
    if (!item || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    result.push(item);
    if (result.length >= max) break;
  }
  return result;
}

export function emptyCcliMeta(): CcliSongMeta {
  return { songNumber: '', title: '', artist: '', writers: [], copyrights: [], administrators: [], copyrightYear: '', themes: [], publicDomain: false, importedFrom: '', importedAt: '' };
}

/** Cleans CCLI metadata from a request or the database; null when there is nothing in it. */
export function sanitizeCcliMeta(raw: unknown): CcliSongMeta | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const meta: CcliSongMeta = {
    songNumber: normalizeCcliNumber(value.songNumber),
    title: text(value.title),
    artist: text(value.artist),
    writers: list(value.writers),
    copyrights: list(value.copyrights),
    administrators: list(value.administrators),
    copyrightYear: (/\b(1[5-9]\d\d|20\d\d)\b/.exec(text(value.copyrightYear, 20)) ?? [''])[0]!,
    themes: list(value.themes, 30),
    publicDomain: value.publicDomain === true,
    importedFrom: text(value.importedFrom, 40),
    importedAt: text(value.importedAt, 40),
  };
  const hasContent =
    meta.songNumber || meta.title || meta.artist || meta.writers.length || meta.copyrights.length || meta.administrators.length || meta.copyrightYear || meta.themes.length || meta.publicDomain;
  return hasContent ? meta : null;
}

/** Fills what `existing` is missing from `incoming`; nothing already there is overwritten. */
export function mergeCcliMeta(existing: CcliSongMeta | null | undefined, incoming: CcliSongMeta | null | undefined): CcliSongMeta | null {
  if (!incoming) return existing ?? null;
  if (!existing) return incoming;
  return {
    songNumber: existing.songNumber || incoming.songNumber,
    title: existing.title || incoming.title,
    artist: existing.artist || incoming.artist,
    writers: existing.writers.length ? existing.writers : incoming.writers,
    copyrights: existing.copyrights.length ? existing.copyrights : incoming.copyrights,
    administrators: existing.administrators.length ? existing.administrators : incoming.administrators,
    copyrightYear: existing.copyrightYear || incoming.copyrightYear,
    themes: existing.themes.length ? existing.themes : incoming.themes,
    publicDomain: existing.publicDomain || incoming.publicDomain,
    importedFrom: existing.importedFrom || incoming.importedFrom,
    importedAt: existing.importedAt || incoming.importedAt,
  };
}

/**
 * Splits a SongSelect copyright block ("© 2019 Bethel Music Publishing | Capitol CMG Publishing
 * (Admin. by Capitol CMG Publishing)") into holders, administrators and the year.
 */
export function parseCcliCopyright(copyright: string): Pick<CcliSongMeta, 'copyrights' | 'administrators' | 'copyrightYear' | 'publicDomain'> {
  const administrators: string[] = [];
  let rest = copyright.replace(/\r?\n/g, ' | ');
  rest = rest.replace(/\(?\s*admin(?:\.|istered)?\s*by\s*:?\s*([^)|·]+)\)?/gi, (_match, names: string) => {
    administrators.push(...names.split(/\s*,\s*/));
    return ' | ';
  });
  const year = /\b(1[5-9]\d\d|20\d\d)\b/.exec(rest)?.[1] ?? '';
  const copyrights = rest
    .split(/\s*[|·;]\s*/)
    .map((part) => part.replace(/^(©|\(c\)|copyright)\s*/i, '').replace(/^(1[5-9]\d\d|20\d\d)\s*/, '').trim())
    .filter((part) => part && !/^public domain$/i.test(part));
  return {
    copyrights: list(copyrights),
    administrators: list(administrators),
    copyrightYear: year,
    publicDomain: /public domain/i.test(copyright),
  };
}

/** True when the song needs no CCLI report (public domain). */
export function isPublicDomainSong(song: { copyright?: string; ccliMeta?: CcliSongMeta | null }): boolean {
  return Boolean(song.ccliMeta?.publicDomain) || /public domain/i.test(song.copyright ?? '');
}

// ---------- Tracking what was shown ----------

export interface LiveSongState {
  serviceId: string;
  songId: string;
  live: boolean;
  black: boolean;
}

/**
 * The song a presenter state shows to the audience, or null. A song counts once it is on the
 * audience screens: the presenter is live, not blacked out, and the slide belongs to a song.
 */
export function shownSong(state: LiveSongState | null | undefined): { serviceId: string; songId: string } | null {
  if (!state || !state.live || state.black || !state.serviceId || !state.songId) return null;
  return { serviceId: state.serviceId, songId: state.songId };
}

// ---------- The report ----------

/** One song in one service. `shown` is false for songs that were only planned (published). */
export interface CcliUsageEvent {
  serviceId: string;
  serviceDate: string;
  serviceTitle: string;
  songId: string;
  title: string;
  author: string;
  ccli: string;
  copyright: string;
  publicDomain: boolean;
  shown: boolean;
  shownAt: string;
}

export type CcliExclusionReason = 'no-ccli-number' | 'public-domain' | 'not-shown' | 'excluded';

export interface CcliReportLine {
  songId: string;
  ccli: string;
  title: string;
  author: string;
  counts: Record<CcliCopyType, number>;
  /** Whether the presenter showed it (false: counted from the plan). */
  shown: boolean;
}

export interface CcliReportExclusion {
  songId: string;
  ccli: string;
  title: string;
  reason: CcliExclusionReason;
}

/** An admin's changes to a service's report: songs left out, and copy counts per song. */
export interface CcliReportEdits {
  excludedSongIds: string[];
  counts: Record<string, Partial<Record<CcliCopyType, number>>>;
}

export interface CcliReportContent {
  licenseNumber: string;
  streamingLicenseNumber: string;
  lines: CcliReportLine[];
  excluded: CcliReportExclusion[];
}

export function emptyCounts(): Record<CcliCopyType, number> {
  return { print: 0, digital: 0, record: 0, translate: 0, stream: 0 };
}

export function sanitizeCcliEdits(raw: unknown): CcliReportEdits {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const excludedSongIds = Array.isArray(value.excludedSongIds)
    ? [...new Set(value.excludedSongIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80))].slice(0, 200)
    : [];
  const counts: CcliReportEdits['counts'] = {};
  if (value.counts && typeof value.counts === 'object' && !Array.isArray(value.counts)) {
    for (const [songId, entry] of Object.entries(value.counts as Record<string, unknown>).slice(0, 200)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || songId.length > 80) continue;
      const clean: Partial<Record<CcliCopyType, number>> = {};
      for (const [type, count] of Object.entries(entry as Record<string, unknown>)) {
        if (COPY_TYPE_IDS.has(type) && typeof count === 'number' && Number.isFinite(count)) clean[type as CcliCopyType] = Math.min(10000, Math.max(0, Math.round(count)));
      }
      counts[songId] = clean;
    }
  }
  return { excludedSongIds, counts };
}

/**
 * Builds one service's report from its usage events. A song counts once per service (CCLI
 * counts reproductions per event, not per slide), with one copy of each configured type; Stream
 * is only counted with a Streaming License number. Songs with no CCLI number, public-domain
 * songs, and planned-but-not-shown songs (unless the church counts planned songs) are listed as
 * excluded, so the admin sees why.
 */
export function buildCcliReport(events: CcliUsageEvent[], config: CcliReportingConfig, edits: CcliReportEdits = { excludedSongIds: [], counts: {} }): CcliReportContent {
  const anyShown = events.some((event) => event.shown);
  const types = config.copyTypes.filter((type) => type !== 'stream' || config.streamingLicenseNumber);
  const lines: CcliReportLine[] = [];
  const excluded: CcliReportExclusion[] = [];
  const seen = new Set<string>();
  const sorted = [...events].sort((a, b) => Number(b.shown) - Number(a.shown) || (a.shownAt || '').localeCompare(b.shownAt || '') || a.title.localeCompare(b.title));
  for (const event of sorted) {
    const ccli = normalizeCcliNumber(event.ccli);
    const key = event.songId || (ccli ? `ccli:${ccli}` : `title:${event.title.toLowerCase()}`);
    if (seen.has(key)) continue;
    seen.add(key);
    const base = { songId: event.songId, ccli, title: event.title };
    if (!event.shown && (anyShown || !config.countPlannedWhenNotShown)) excluded.push({ ...base, reason: 'not-shown' });
    else if (event.publicDomain) excluded.push({ ...base, reason: 'public-domain' });
    else if (!ccli) excluded.push({ ...base, reason: 'no-ccli-number' });
    else if (edits.excludedSongIds.includes(event.songId)) excluded.push({ ...base, reason: 'excluded' });
    else {
      const counts = emptyCounts();
      for (const type of types) counts[type] = 1;
      Object.assign(counts, edits.counts[event.songId] ?? {});
      if (!config.streamingLicenseNumber) counts.stream = 0;
      lines.push({ ...base, author: event.author, counts, shown: event.shown });
    }
  }
  // Two library songs with the same CCLI number are one song to CCLI.
  const merged = new Map<string, CcliReportLine>();
  for (const line of lines) {
    const existing = merged.get(line.ccli);
    if (!existing) merged.set(line.ccli, line);
    else for (const type of Object.keys(existing.counts) as CcliCopyType[]) existing.counts[type] = Math.max(existing.counts[type], line.counts[type]);
  }
  return {
    licenseNumber: config.licenseNumber,
    streamingLicenseNumber: config.streamingLicenseNumber,
    lines: [...merged.values()].filter((line) => Object.values(line.counts).some((count) => count > 0)),
    excluded,
  };
}

/** The date (YYYY-MM-DD) a service's report becomes ready. */
export function ccliReportDueDate(serviceDate: string, delayDays: number): string {
  const date = new Date(`${serviceDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return serviceDate;
  date.setUTCDate(date.getUTCDate() + Math.max(0, delayDays));
  return date.toISOString().slice(0, 10);
}

/** Today's date (YYYY-MM-DD) in the computer's own time zone, not UTC. */
export function localDate(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export interface CcliReportSummaryRow {
  serviceDate: string;
  serviceTitle: string;
  content: CcliReportContent;
}

function csvCell(value: string | number): string {
  return `"${String(value).replace(/"/g, '""')}"`;
}

/**
 * The reports as a CSV with one row per song and a column per CCLI copy type, totalled over the
 * services. CCLI has no file upload, so this is the checklist for entering songs at
 * reporting.ccli.com (and the church's own record).
 */
export function ccliReportCsv(reports: CcliReportSummaryRow[]): string {
  const totals = new Map<string, { ccli: string; title: string; author: string; counts: Record<CcliCopyType, number>; services: Set<string> }>();
  for (const report of reports) {
    for (const line of report.content.lines) {
      const entry = totals.get(line.ccli) ?? { ccli: line.ccli, title: line.title, author: line.author, counts: emptyCounts(), services: new Set<string>() };
      for (const type of Object.keys(entry.counts) as CcliCopyType[]) entry.counts[type] += line.counts[type];
      entry.services.add(`${report.serviceDate} ${report.serviceTitle}`);
      totals.set(line.ccli, entry);
    }
  }
  const header = ['CCLI Song #', 'Title', 'Authors', 'Print', 'Digital', 'Record', 'Translate', 'Stream', 'Services'];
  const rows = [...totals.values()]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((entry) =>
      [entry.ccli, entry.title, entry.author, entry.counts.print, entry.counts.digital, entry.counts.record, entry.counts.translate, entry.counts.stream, [...entry.services].sort().join('; ')]
        .map(csvCell)
        .join(','),
    );
  return `﻿${[header.map(csvCell).join(','), ...rows].join('\r\n')}\r\n`;
}
