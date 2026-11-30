/**
 * Where a library song came from, when it was imported from an outside catalog (CCLI SongSelect).
 * Kept on the song (songs.source, JSON). The imported files themselves are stored unmodified on the
 * server under song-files/{ccliId}/{resource}/{key}/; only their details are listed here.
 */

export type SongResource = 'lyrics' | 'chords' | 'lead';
export type SongFileFormat = '' | 'text';

/** One line of a chord chart: the chord line (spaced over the lyric) and the lyric line under it. */
export interface SongChordChartLine {
  chords: string;
  lyrics: string;
}

/**
 * A chord chart read from SongSelect's chord sheet as text (chords over lyrics), in one key.
 * Stored next to the PDF as song-files/{ccliId}/chords/{key}/chords-{key}.txt and here as data.
 */
export interface SongChordChart {
  key: string;
  /** The SongSelect chord sheet page it was read from. */
  sourceUrl: string;
  ccliId: string;
  /** SongSelect's copyright / attribution text, as shown. */
  attribution: string;
  /** The stored text file (SongSourceFile id). */
  fileId: string;
  readAt: string;
  sections: { label: string; lines: SongChordChartLine[] }[];
}

export interface SongSourceFile {
  id: string;
  resource: SongResource;
  /** The key exactly as SongSelect spells it (e.g. "Bb", "F#"); empty for lyrics. */
  key: string;
  /** '' for the file as SongSelect exported it; 'text' for the chord chart saved as plain text. */
  format: SongFileFormat;
  filename: string;
  mimeType: string;
  size: number;
  /** The SongSelect page the file was downloaded from (not the temporary download URL). */
  sourceUrl: string;
  importedAt: string;
}

export interface SongSource {
  provider: 'songselect';
  ccliId: string;
  songUrl: string;
  lyricsUrl: string;
  chordsUrl: string;
  leadUrl: string;
  /** The keys SongSelect offers for this song, in its own spelling and order. */
  keys: string[];
  defaultKey: string;
  /** SongSelect's copyright / attribution text, kept as shown. */
  attribution: string;
  files: SongSourceFile[];
  /** Chord charts as data, one per key (added with the text file through the files endpoint). */
  chordCharts: SongChordChart[];
}

const str = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const isResource = (value: unknown): value is SongResource => value === 'lyrics' || value === 'chords' || value === 'lead';

/** Accepts only http(s) URLs. */
function url(value: unknown): string {
  const text = str(value, 1000);
  return /^https?:\/\//i.test(text) ? text : '';
}

export function sanitizeSongSourceFile(value: unknown): SongSourceFile | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!isResource(raw.resource) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: str(raw.id, 80),
    resource: raw.resource,
    key: str(raw.key, 12),
    format: raw.format === 'text' ? 'text' : '',
    filename: str(raw.filename, 255),
    mimeType: str(raw.mimeType, 120),
    size: Number.isFinite(Number(raw.size)) ? Math.max(0, Math.round(Number(raw.size))) : 0,
    sourceUrl: url(raw.sourceUrl),
    importedAt: str(raw.importedAt, 40),
  };
}

export function sanitizeChordChart(value: unknown): SongChordChart | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const key = str(raw.key, 12).trim();
  if (!key || !Array.isArray(raw.sections)) return null;
  const sections = raw.sections
    .filter((section): section is Record<string, unknown> => !!section && typeof section === 'object')
    .slice(0, 80)
    .map((section) => ({
      label: str(section.label, 80).trim(),
      lines: (Array.isArray(section.lines) ? section.lines : [])
        .filter((line): line is Record<string, unknown> => !!line && typeof line === 'object')
        .slice(0, 120)
        .map((line) => ({ chords: str(line.chords, 400).replace(/\s+$/, ''), lyrics: str(line.lyrics, 400).trim() }))
        .filter((line) => line.chords.trim() || line.lyrics),
    }))
    .filter((section) => section.lines.length > 0);
  if (!sections.length) return null;
  return {
    key,
    sourceUrl: url(raw.sourceUrl),
    ccliId: str(raw.ccliId, 20).replace(/\D/g, ''),
    attribution: str(raw.attribution, 2000),
    fileId: str(raw.fileId, 80),
    readAt: str(raw.readAt, 40),
    sections,
  };
}

/** Sanitizes a stored or submitted source. Returns null for anything that isn't a SongSelect source. */
export function sanitizeSongSource(value: unknown): SongSource | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (raw.provider !== 'songselect') return null;
  const ccliId = str(raw.ccliId, 20).replace(/\D/g, '');
  if (!ccliId) return null;
  const keys = Array.isArray(raw.keys)
    ? [...new Set(raw.keys.filter((key): key is string => typeof key === 'string').map((key) => key.trim().slice(0, 12)).filter(Boolean))].slice(0, 24)
    : [];
  const files = Array.isArray(raw.files)
    ? raw.files.map(sanitizeSongSourceFile).filter((file): file is SongSourceFile => file !== null).slice(0, 200)
    : [];
  const charts = Array.isArray(raw.chordCharts) ? raw.chordCharts.map(sanitizeChordChart).filter((chart): chart is SongChordChart => chart !== null) : [];
  const chordCharts = charts.filter((chart, index) => charts.findIndex((other) => other.key === chart.key) === index).slice(0, 24);
  return {
    provider: 'songselect',
    ccliId,
    songUrl: url(raw.songUrl),
    lyricsUrl: url(raw.lyricsUrl),
    chordsUrl: url(raw.chordsUrl),
    leadUrl: url(raw.leadUrl),
    keys,
    defaultKey: str(raw.defaultKey, 12),
    attribution: str(raw.attribution, 2000),
    files,
    chordCharts,
  };
}

/** A SongSelect song page: /songs/{id}/{slug} with an optional view (lyrics, chord sheet, lead sheet). */
export interface SongSelectPage {
  ccliId: string;
  slug: string;
  view: 'song' | 'lyrics' | 'chords' | 'lead';
}

const VIEWS: Record<string, SongSelectPage['view']> = {
  viewlyrics: 'lyrics',
  viewchordsheet: 'chords',
  viewleadsheet: 'lead',
};

/**
 * Recognizes a SongSelect song URL. `allowedOrigins` are the only origins accepted (normally just
 * https://songselect.ccli.com). Returns null for anything else.
 */
export function parseSongSelectUrl(href: string, allowedOrigins: string[]): SongSelectPage | null {
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (!allowedOrigins.includes(parsed.origin)) return null;
  const match = /^\/songs\/(\d{1,12})\/([a-z0-9-]{1,200})(?:\/(viewlyrics|viewchordsheet|viewleadsheet))?\/?$/i.exec(parsed.pathname);
  if (!match) return null;
  return { ccliId: match[1]!, slug: match[2]!.toLowerCase(), view: match[3] ? VIEWS[match[3].toLowerCase()]! : 'song' };
}

/** The page URLs for a song (on the same origin as the page it was found on). */
export function songSelectUrls(origin: string, page: Pick<SongSelectPage, 'ccliId' | 'slug'>) {
  const base = `${origin}/songs/${page.ccliId}/${page.slug}`;
  return { songUrl: base, lyricsUrl: `${base}/viewlyrics`, chordsUrl: `${base}/viewchordsheet`, leadUrl: `${base}/viewleadsheet` };
}

/** Whether a resource in a key (and format: '' the exported file, 'text' the chord chart) is already stored (so an import can resume). */
export function hasSongFile(source: SongSource | null | undefined, resource: SongResource, key: string, format: SongFileFormat = ''): boolean {
  return Boolean(source?.files.some((file) => file.resource === resource && (file.format || '') === format && (resource === 'lyrics' || file.key === key)));
}

/** The chord chart as plain text: a header, then each section with chord lines over lyric lines. */
export function chordChartText(chart: SongChordChart, title: string): string {
  const out = [title, `Key: ${chart.key}`, ''];
  for (const section of chart.sections) {
    if (section.label) out.push(section.label);
    for (const line of section.lines) {
      if (line.chords.trim()) out.push(line.chords);
      if (line.lyrics) out.push(line.lyrics);
    }
    out.push('');
  }
  if (chart.attribution) out.push(chart.attribution);
  if (chart.ccliId) out.push(`CCLI Song # ${chart.ccliId}`);
  if (chart.sourceUrl) out.push(`Source: ${chart.sourceUrl}`);
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/** A safe single path segment for storing files (keeps SongSelect's key spelling, e.g. "C#", "Bb"). */
export function safePathSegment(value: string, fallback: string): string {
  const cleaned = value
    .normalize('NFKC')
    .replace(/#/g, '#')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}
