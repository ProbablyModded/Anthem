/**
 * Band tablets (/band): the musician's view of a service. Shared by the server (which builds the
 * view and saves edits) and the web tablet page.
 */
import type { SongArrangement, SongGroup } from './arrangement.js';
import { currentGroupOrder, slideGroups } from './arrangement.js';
import { chordsInKey, isChordToken, normalizeKeyName } from './transpose.js';
import type { ServiceItem, ServiceSection, Song } from './types.js';

/** A chord chart line: chords spaced over the lyric under them (either can be empty). */
export interface BandChartLine {
  chords: string;
  lyrics: string;
}

export interface BandChartSection {
  label: string;
  lines: BandChartLine[];
}

/**
 * A chord chart in one key, as text read from SongSelect's chord sheet (song.source.chordCharts),
 * kept loosely typed here so the band view works whether or not a song has one.
 */
export interface BandChart {
  key: string;
  sections: BandChartSection[];
  fileId?: string;
  attribution?: string;
}

/** One service item as the band sees it (no slide designs). */
export interface BandItem {
  id: string;
  type: ServiceItem['type'];
  title: string;
  section: ServiceSection;
  notes: string;
  songId: string | null;
  /** The song's groups (Verse 1, Chorus…), the arrangements and which one plays. */
  groups: SongGroup[];
  arrangements: SongArrangement[];
  arrangementId: string;
  /** What the slides play now, repeats included. */
  order: string[];
  /** The key the band plays this song in for this service ('' = the song's own key). */
  bandKey: string;
  updatedAt: string;
}

export interface BandKeyRequest {
  id: string;
  songId: string;
  songTitle: string;
  key: string;
  requestedBy: string;
  requestedAt: string;
}

/** The groups of a song item (stored song components, completed from the slides). */
export function itemSongGroups(item: Pick<ServiceItem, 'slides' | 'meta'>): SongGroup[] {
  const stored = item.meta?.songGroups;
  const groups = Array.isArray(stored) ? (stored as SongGroup[]).filter((group) => group && typeof group.id === 'string') : [];
  return slideGroups(item.slides, groups);
}

export function itemArrangementIdOf(item: Pick<ServiceItem, 'meta'>): string {
  const stored = Array.isArray(item.meta?.arrangements) ? (item.meta.arrangements as SongArrangement[]) : [];
  const id = typeof item.meta?.arrangementId === 'string' ? item.meta.arrangementId : '';
  return stored.some((entry) => entry.id === id) ? id : stored[0]?.id ?? 'default';
}

/** The item's arrangements; the active one always shows what the slides actually play. */
export function itemSongArrangements(item: Pick<ServiceItem, 'slides' | 'meta'>): SongArrangement[] {
  const stored = Array.isArray(item.meta?.arrangements) ? (item.meta.arrangements as SongArrangement[]) : [];
  const current = currentGroupOrder(item.slides, itemSongGroups(item));
  if (stored.length === 0) return [{ id: 'default', name: 'Default', order: current }];
  const activeId = itemArrangementIdOf(item);
  return stored.map((entry) => (entry.id === activeId ? { ...entry, order: current } : entry));
}

export function toBandItem(item: ServiceItem): BandItem {
  const song = item.type === 'song';
  const groups = song ? itemSongGroups(item) : [];
  const songId = song ? (typeof item.meta?.songId === 'string' ? item.meta.songId : item.sourceId ?? null) : null;
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    section: item.section ?? 'service',
    notes: item.notes ?? '',
    songId,
    groups,
    arrangements: song ? itemSongArrangements(item) : [],
    arrangementId: song ? itemArrangementIdOf(item) : '',
    order: song ? currentGroupOrder(item.slides, groups) : [],
    bandKey: typeof item.meta?.bandKey === 'string' ? item.meta.bandKey : '',
    updatedAt: item.updatedAt,
  };
}

/** The song's chord charts from SongSelect (one per key), when it has any. */
export function songCharts(song: Pick<Song, 'source'> | null | undefined): BandChart[] {
  const charts = (song?.source as { chordCharts?: unknown } | null | undefined)?.chordCharts;
  if (!Array.isArray(charts)) return [];
  return charts.filter(
    (chart): chart is BandChart => Boolean(chart) && typeof chart.key === 'string' && Array.isArray(chart.sections),
  );
}

const SECTION_LABEL =
  /^\s*\[?\s*((?:verse|chorus|pre[- ]?chorus|post[- ]?chorus|bridge|tag|intro|outro|interlude|instrumental|ending|vamp|turnaround|refrain|hook|breakdown|break|coda|misc|channel|solo|blank)(?:\s*\d+[ab]?)?(?:\s*(?:\(\s*[^)]{0,20}\)|[x×]\s*\d+))?)\s*\]?\s*:?\s*$/i;

/** The section label a line names ("Verse 1", "[Chorus]", "Bridge x2", "Pre-Chorus:"), or null. */
export function parseSectionLabel(line: string): string | null {
  const match = SECTION_LABEL.exec(line);
  return match && !isChordLine(line) ? match[1]!.trim().slice(0, 80) : null;
}

/** A line made only of chords (and bar marks / repeat counts). */
export function isChordLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  let chords = 0;
  for (const token of tokens) {
    if (/^[|/\-–.:x×\d()]+$/i.test(token) || /^\(?x\d+\)?$/i.test(token) || /^N\.?C\.?$/i.test(token)) continue;
    if (!isChordToken(token)) return false;
    chords += 1;
  }
  return chords > 0;
}

/** Chart → editable text: a label line per section, chord lines over lyric lines. */
export function chartToText(sections: BandChartSection[]): string {
  const out: string[] = [];
  for (const section of sections) {
    if (section.label) out.push(`[${section.label}]`);
    for (const line of section.lines) {
      if (line.chords.trim()) out.push(line.chords.replace(/\s+$/, ''));
      if (line.lyrics) out.push(line.lyrics);
    }
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Editable text → chart sections. A label is a line like "Verse 1" or "[Chorus]"; a chord line
 * pairs with the lyric line under it. Blank lines are ignored.
 */
export function parseChartText(text: string): BandChartSection[] {
  const sections: BandChartSection[] = [];
  let current: BandChartSection | null = null;
  let pendingChords: string | null = null;
  const section = () => {
    if (!current) {
      current = { label: '', lines: [] };
      sections.push(current);
    }
    return current;
  };
  const flush = () => {
    if (pendingChords !== null) section().lines.push({ chords: pendingChords, lyrics: '' });
    pendingChords = null;
  };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n').slice(0, 2000)) {
    const line = raw.replace(/\t/g, '    ').replace(/\s+$/, '');
    if (!line.trim()) {
      flush();
      continue;
    }
    const label = SECTION_LABEL.exec(line);
    if (label && !isChordLine(line)) {
      flush();
      current = { label: label[1]!.trim().slice(0, 80), lines: [] };
      sections.push(current);
      continue;
    }
    if (isChordLine(line)) {
      flush();
      pendingChords = line.slice(0, 400);
      continue;
    }
    section().lines.push({ chords: pendingChords ?? '', lyrics: line.trim().slice(0, 400) });
    pendingChords = null;
  }
  flush();
  return sections.filter((entry) => entry.lines.length > 0 || entry.label).slice(0, 80);
}

/** Chart sections with their chords moved from one key to another. */
export function chartInKey(sections: BandChartSection[], fromKey: string, toKey: string): BandChartSection[] {
  if (!fromKey || !toKey || fromKey === toKey) return sections;
  return sections.map((entry) => ({
    ...entry,
    lines: entry.lines.map((line) => ({ ...line, chords: line.chords ? chordsInKey(line.chords, fromKey, toKey) : '' })),
  }));
}

function labelKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Chart sections in the order the service plays the song (Verse 1, Chorus, Verse 2, Chorus…),
 * matched by label. Returns null when the labels don't line up well enough to trust.
 */
export function chartInArrangement(
  sections: BandChartSection[],
  order: string[],
  groups: SongGroup[],
): BandChartSection[] | null {
  if (order.length === 0 || sections.length === 0) return null;
  const byLabel = new Map<string, BandChartSection>();
  for (const entry of sections) if (entry.label && !byLabel.has(labelKey(entry.label))) byLabel.set(labelKey(entry.label), entry);
  const labels = new Map(groups.map((group) => [group.id, group.label]));
  const result: BandChartSection[] = [];
  let matched = 0;
  for (const id of order) {
    const label = labels.get(id) ?? '';
    const found = byLabel.get(labelKey(label)) ?? byLabel.get(labelKey(label.replace(/\s*1$/, '')));
    if (found) {
      matched += 1;
      result.push({ ...found, label });
    } else if (label) {
      result.push({ label, lines: [] });
    }
  }
  return matched >= Math.max(1, Math.ceil(order.length / 2)) ? result : null;
}

/** A song section's own chord text (chords over lyrics) as chart lines. */
export function sectionChordLines(chords: string, lyrics: string): BandChartLine[] {
  if (chords.trim()) {
    const parsed = parseChartText(chords);
    const lines = parsed.flatMap((entry) => entry.lines);
    if (lines.length > 0) return lines;
  }
  return lyrics
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ chords: '', lyrics: line }));
}

/**
 * A song slide's chords as the band plays them: moved from the song's key into the service's band
 * key (item meta `bandKey`) when one is set. `key` is the key shown, `from` the song's own key when
 * they differ ('' otherwise).
 */
export function bandChords(chords: string, meta: Record<string, unknown> | null | undefined): { chords: string; key: string; from: string } {
  const songKey = typeof meta?.songKey === 'string' ? normalizeKeyName(meta.songKey) : '';
  const bandKey = typeof meta?.bandKey === 'string' ? normalizeKeyName(meta.bandKey) : '';
  const key = bandKey || songKey;
  if (!chords || !songKey || !bandKey || bandKey === songKey) return { chords, key, from: '' };
  return { chords: chordsInKey(chords, songKey, bandKey), key, from: songKey };
}
