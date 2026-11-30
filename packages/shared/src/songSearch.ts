/**
 * Song library search: title, author, CCLI number and lyrics, forgiving about case, accents and
 * punctuation ("its" finds "It's", "10000 reasons" finds "10,000 Reasons"). Results are ranked:
 * title matches first, then CCLI number, author, and lyrics.
 */
import type { Song } from './types.js';

export type SongMatchField = 'title' | 'ccli' | 'author' | 'lyrics';

export interface SongMatch {
  field: SongMatchField;
  /** Higher is better. */
  score: number;
  /** For lyric matches: the section label and the matching line. */
  section?: string;
  snippet?: string;
}

/** Lowercase, accents removed, punctuation (and apostrophes) dropped, spaces collapsed. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function words(value: string): string[] {
  return normalizeSearchText(value).split(' ').filter(Boolean);
}

const containsAll = (haystack: string, needles: string[]) => needles.every((word) => haystack.includes(word));

type SearchableSong = Pick<Song, 'title' | 'author' | 'ccli' | 'sections'>;

/** How a song matches a query, or null when it doesn't. An empty query matches everything. */
export function matchSong(song: SearchableSong, query: string): SongMatch | null {
  const phrase = normalizeSearchText(query);
  const terms = words(query);
  if (terms.length === 0) return { field: 'title', score: 0 };

  const digits = query.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\s#\d-]*$/.test(query.replace(/ccli/i, '')) && song.ccli.replace(/\D/g, '') === digits) {
    return { field: 'ccli', score: 95 };
  }

  const title = normalizeSearchText(song.title);
  if (title === phrase) return { field: 'title', score: 100 };
  if (title.startsWith(phrase)) return { field: 'title', score: 90 };
  if (` ${title} `.includes(` ${phrase} `)) return { field: 'title', score: 85 };
  if (containsAll(title, terms)) return { field: 'title', score: 80 };

  if (digits.length >= 3 && song.ccli.replace(/\D/g, '').includes(digits) && terms.every((term) => /^\d+$/.test(term))) {
    return { field: 'ccli', score: 70 };
  }

  const author = normalizeSearchText(song.author);
  if (author && containsAll(author, terms)) return { field: 'author', score: 60 };

  // Lyrics: a line with the whole phrase beats a section with every word.
  let best: SongMatch | null = null;
  for (const section of song.sections ?? []) {
    const lines = (section.text ?? '').split('\n');
    for (const line of lines) {
      if (phrase.length >= 3 && normalizeSearchText(line).includes(phrase)) {
        return { field: 'lyrics', score: 50, section: section.label, snippet: line.trim().slice(0, 160) };
      }
    }
    if (!best && containsAll(normalizeSearchText(section.text ?? ''), terms)) {
      const line = lines.find((entry) => terms.some((term) => normalizeSearchText(entry).includes(term))) ?? lines[0] ?? '';
      best = { field: 'lyrics', score: 40, section: section.label, snippet: line.trim().slice(0, 160) };
    }
  }
  if (best) return best;

  // Every word somewhere in the song (title, author and lyrics together).
  const everything = [title, author, ...(song.sections ?? []).map((section) => normalizeSearchText(section.text ?? ''))].join(' ');
  if (containsAll(everything, terms)) return { field: 'lyrics', score: 20 };
  return null;
}

/** The songs matching a query, best first (then by title). */
export function searchSongs<T extends SearchableSong>(songs: T[], query: string): Array<{ song: T; match: SongMatch }> {
  return songs
    .map((song) => ({ song, match: matchSong(song, query) }))
    .filter((entry): entry is { song: T; match: SongMatch } => entry.match !== null)
    .sort((a, b) => b.match.score - a.match.score || a.song.title.localeCompare(b.song.title, undefined, { sensitivity: 'base', numeric: true }));
}
