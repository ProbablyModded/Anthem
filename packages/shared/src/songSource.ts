/**
 * Where a library song came from, when it was imported from an outside catalog (CCLI SongSelect).
 * Kept on the song (songs.source, JSON). The imported files themselves are stored unmodified on the
 * server under song-files/{ccliId}/{resource}/{key}/; only their details are listed here.
 */

export type SongResource = 'lyrics' | 'chords' | 'lead';

export interface SongSourceFile {
  id: string;
  resource: SongResource;
  /** The key exactly as SongSelect spells it (e.g. "Bb", "F#"); empty for lyrics. */
  key: string;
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
    filename: str(raw.filename, 255),
    mimeType: str(raw.mimeType, 120),
    size: Number.isFinite(Number(raw.size)) ? Math.max(0, Math.round(Number(raw.size))) : 0,
    sourceUrl: url(raw.sourceUrl),
    importedAt: str(raw.importedAt, 40),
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

/** Whether a resource in a key is already stored (so an import can resume). */
export function hasSongFile(source: SongSource | null | undefined, resource: SongResource, key: string): boolean {
  return Boolean(source?.files.some((file) => file.resource === resource && (resource === 'lyrics' || file.key === key)));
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
