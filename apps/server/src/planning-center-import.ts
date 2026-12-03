/**
 * Turning a Planning Center Services plan into an Anthem service. Everything here is pure (no
 * database or network) so it can be tested on its own: the route fetches the plan, reads the
 * song library, calls buildImportSteps, then creates the items through Anthem's own service API.
 *
 * Mapping:
 *  - Plan item service_position "pre" / "during" / "post" → Anthem's Pre-Service / Service /
 *    Post-Service sections.
 *  - Song items → a song item from the library, matched by CCLI number first, then by title
 *    (accents and punctuation ignored, author used to break ties). With no match: a new library
 *    song from the arrangement's lyrics when "create missing songs" is on and there are lyrics,
 *    otherwise a note so the operator can see what is missing.
 *  - Headers, media and other items → notes (title + description), keeping the plan's order.
 */
import { normalizeSearchText, parseSongFile, type ServiceSection } from '@anthem/shared';
import type { JsonApiResource } from './planning-center.js';

export interface PcoSong {
  id: string;
  title: string;
  author: string;
  ccli: string;
  copyright: string;
}

export interface PcoArrangement {
  id: string;
  name: string;
  lyrics: string;
  sequence: string[];
  bpm: string;
}

export interface PcoPlanItem {
  id: string;
  title: string;
  itemType: string;
  sequence: number;
  description: string;
  lengthSeconds: number;
  servicePosition: string;
  keyName: string;
  song: PcoSong | null;
  arrangement: PcoArrangement | null;
}

export interface PcoPlanSummary {
  id: string;
  title: string;
  seriesTitle: string;
  dates: string;
  sortDate: string;
  itemsCount: number;
}

export interface PcoTeamMember {
  id: string;
  name: string;
  position: string;
  status: string;
}

export interface LibrarySong {
  id: string;
  title: string;
  author: string;
  ccli: string;
}

export interface ImportStep {
  pcoItemId: string;
  section: ServiceSection;
  type: 'song' | 'note';
  title: string;
  notes: string;
  /** Library song to use (type song). */
  songId?: string;
  /** A library song to create first (type song), from the arrangement's lyrics. */
  createSong?: {
    title: string;
    author: string;
    ccli: string;
    copyright: string;
    songKey: string;
    tempo: string;
    sections: Array<{ label: string; text: string; chords: string }>;
  };
  match: 'ccli' | 'title' | 'created' | 'missing' | null;
  meta: Record<string, unknown>;
}

const str = (value: unknown) => (value === null || value === undefined ? '' : String(value));

function relationshipId(resource: JsonApiResource, name: string): string | null {
  const data = resource.relationships?.[name]?.data;
  return data && !Array.isArray(data) ? data.id : null;
}

/** Reads the items endpoint's response (with include=song,arrangement). */
export function parsePlanItems(data: JsonApiResource[], included: JsonApiResource[]): PcoPlanItem[] {
  const byKey = new Map(included.map((resource) => [`${resource.type}:${resource.id}`, resource]));
  return data
    .filter((resource) => resource.type === 'Item')
    .map((resource) => {
      const attributes = resource.attributes ?? {};
      const songId = relationshipId(resource, 'song');
      const arrangementId = relationshipId(resource, 'arrangement');
      const songResource = songId ? byKey.get(`Song:${songId}`) : undefined;
      const arrangementResource = arrangementId ? byKey.get(`Arrangement:${arrangementId}`) : undefined;
      return {
        id: resource.id,
        title: str(attributes.title).trim(),
        itemType: str(attributes.item_type) || 'item',
        sequence: Number(attributes.sequence ?? 0) || 0,
        description: str(attributes.description).trim(),
        lengthSeconds: Number(attributes.length ?? 0) || 0,
        servicePosition: str(attributes.service_position) || 'during',
        keyName: str(attributes.key_name),
        song: songId
          ? {
              id: songId,
              title: str(songResource?.attributes.title) || str(attributes.title),
              author: str(songResource?.attributes.author),
              ccli: str(songResource?.attributes.ccli_number),
              copyright: str(songResource?.attributes.copyright),
            }
          : null,
        arrangement: arrangementId
          ? {
              id: arrangementId,
              name: str(arrangementResource?.attributes.name),
              lyrics: str(arrangementResource?.attributes.lyrics),
              sequence: Array.isArray(arrangementResource?.attributes.sequence)
                ? (arrangementResource!.attributes.sequence as unknown[]).map(str)
                : [],
              bpm: str(arrangementResource?.attributes.bpm),
            }
          : null,
      };
    })
    .sort((a, b) => a.sequence - b.sequence);
}

export function parsePlan(resource: JsonApiResource): PcoPlanSummary {
  const attributes = resource.attributes ?? {};
  return {
    id: resource.id,
    title: str(attributes.title),
    seriesTitle: str(attributes.series_title),
    dates: str(attributes.dates),
    sortDate: str(attributes.sort_date),
    itemsCount: Number(attributes.items_count ?? 0) || 0,
  };
}

export function parseTeamMembers(data: JsonApiResource[]): PcoTeamMember[] {
  return data
    .filter((resource) => resource.type === 'PlanPerson')
    .map((resource) => ({
      id: resource.id,
      name: str(resource.attributes.name),
      position: str(resource.attributes.team_position_name),
      status: str(resource.attributes.status),
    }));
}

/** A plan's title for Anthem: its title, else its series, else its dates. */
export function planTitle(plan: PcoPlanSummary, serviceTypeName = ''): string {
  return (plan.title || plan.seriesTitle || serviceTypeName || plan.dates || 'Planning Center plan').slice(0, 300);
}

/** The plan's date (YYYY-MM-DD) from sort_date, or today. */
export function planDate(plan: PcoPlanSummary): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(plan.sortDate);
  return match ? match[1]! : new Date().toISOString().slice(0, 10);
}

const digits = (value: string) => value.replace(/\D/g, '').replace(/^0+/, '');

/** Finds a library song for a Planning Center song: CCLI number, then title (author breaks ties). */
export function matchLibrarySong(song: PcoSong, library: LibrarySong[]): { songId: string; by: 'ccli' | 'title' } | null {
  const ccli = digits(song.ccli);
  if (ccli) {
    const byCcli = library.find((entry) => digits(entry.ccli) === ccli);
    if (byCcli) return { songId: byCcli.id, by: 'ccli' };
  }
  const title = normalizeSearchText(song.title);
  if (!title) return null;
  const byTitle = library.filter((entry) => normalizeSearchText(entry.title) === title);
  if (byTitle.length === 0) return null;
  if (byTitle.length > 1 && song.author) {
    const author = normalizeSearchText(song.author);
    const sameAuthor = byTitle.find((entry) => {
      const candidate = normalizeSearchText(entry.author);
      return candidate && (candidate.includes(author) || author.includes(candidate));
    });
    if (sameAuthor) return { songId: sameAuthor.id, by: 'title' };
  }
  // A library song with a different CCLI number is a different song.
  const compatible = byTitle.find((entry) => !ccli || !digits(entry.ccli));
  return compatible ? { songId: compatible.id, by: 'title' } : null;
}

export function sectionFor(position: string): ServiceSection {
  if (position === 'pre') return 'pre';
  if (position === 'post') return 'post';
  return 'service';
}

function formatLength(seconds: number): string {
  if (!seconds) return '';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/** Lyrics from a Planning Center arrangement as Anthem song sections (empty when there are none). */
export function sectionsFromLyrics(lyrics: string): Array<{ label: string; text: string; chords: string }> {
  if (!lyrics.trim()) return [];
  try {
    return parseSongFile('planning-center.txt', lyrics).sections.map((section) => ({
      label: section.label,
      text: section.text,
      chords: section.chords,
    }));
  } catch {
    return [{ label: 'Lyrics', text: lyrics.trim(), chords: '' }];
  }
}

export interface ImportOptions {
  createMissingSongs?: boolean;
  /** Skip headers and other non-song items. */
  songsOnly?: boolean;
}

export function buildImportSteps(items: PcoPlanItem[], library: LibrarySong[], options: ImportOptions = {}): ImportStep[] {
  const steps: ImportStep[] = [];
  for (const item of items) {
    const section = sectionFor(item.servicePosition);
    const pcoMeta = {
      itemId: item.id,
      itemType: item.itemType,
      ...(item.song ? { songId: item.song.id } : {}),
      ...(item.arrangement ? { arrangementId: item.arrangement.id, arrangementName: item.arrangement.name, sequence: item.arrangement.sequence } : {}),
      ...(item.keyName ? { key: item.keyName } : {}),
      ...(item.lengthSeconds ? { lengthSeconds: item.lengthSeconds } : {}),
    };
    const meta = { planningCenter: pcoMeta };

    if (item.itemType === 'song' && item.song) {
      const found = matchLibrarySong(item.song, library);
      if (found) {
        steps.push({ pcoItemId: item.id, section, type: 'song', title: item.song.title, notes: item.description, songId: found.songId, match: found.by, meta });
        continue;
      }
      const sections = options.createMissingSongs ? sectionsFromLyrics(item.arrangement?.lyrics ?? '') : [];
      if (sections.length > 0) {
        steps.push({
          pcoItemId: item.id,
          section,
          type: 'song',
          title: item.song.title,
          notes: item.description,
          createSong: {
            title: item.song.title,
            author: item.song.author,
            ccli: item.song.ccli,
            copyright: item.song.copyright,
            songKey: item.keyName,
            tempo: item.arrangement?.bpm ?? '',
            sections,
          },
          match: 'created',
          meta,
        });
        continue;
      }
      const missing = [
        'Not in the Anthem song library yet.',
        item.song.ccli ? `CCLI ${item.song.ccli}` : '',
        item.song.author,
        item.keyName ? `Key ${item.keyName}` : '',
        item.description,
      ].filter(Boolean).join('\n');
      steps.push({ pcoItemId: item.id, section, type: 'note', title: item.song.title || item.title, notes: missing, match: 'missing', meta });
      continue;
    }

    if (options.songsOnly) continue;
    const notes = [item.itemType === 'header' ? 'Header' : '', formatLength(item.lengthSeconds), item.description]
      .filter(Boolean)
      .join('\n');
    steps.push({ pcoItemId: item.id, section, type: 'note', title: item.title || 'Untitled item', notes, match: null, meta });
  }
  return steps;
}
