import type { Media, MediaKind } from '@anthem/shared';

export type MediaTypeFilter = 'all' | MediaKind;
export type MediaSort = 'newest' | 'oldest' | 'name-asc' | 'name-desc' | 'largest' | 'smallest' | 'longest';

export const MEDIA_SORTS: Array<[MediaSort, string]> = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['name-asc', 'Name A–Z'],
  ['name-desc', 'Name Z–A'],
  ['largest', 'Largest first'],
  ['smallest', 'Smallest first'],
  ['longest', 'Longest first'],
];

export const MEDIA_TYPE_LABELS: Record<MediaTypeFilter, string> = {
  all: 'All',
  image: 'Images',
  video: 'Videos',
  audio: 'Audio',
  other: 'Other',
};

/** Sentinel folder value for items that have no folder. */
export const NO_FOLDER = '\u0000none';

export interface MediaQuery {
  search: string;
  type: MediaTypeFilter;
  folder: string;
  tags: string[];
  sort: MediaSort;
}

export function filterMedia(media: Media[], query: MediaQuery): Media[] {
  const search = query.search.trim().toLowerCase();
  const tags = query.tags.map((tag) => tag.toLowerCase());
  const result = media.filter((item) => {
    if (query.type !== 'all' && item.kind !== query.type) return false;
    if (query.folder === NO_FOLDER ? item.folder : query.folder && item.folder !== query.folder) return false;
    if (tags.length > 0) {
      const own = item.tags.map((tag) => tag.toLowerCase());
      if (!tags.every((tag) => own.includes(tag))) return false;
    }
    if (search && !item.originalName.toLowerCase().includes(search)) return false;
    return true;
  });
  const byName = (a: Media, b: Media) => a.originalName.localeCompare(b.originalName, undefined, { numeric: true, sensitivity: 'base' });
  const byDate = (a: Media, b: Media) => a.createdAt.localeCompare(b.createdAt);
  const sorters: Record<MediaSort, (a: Media, b: Media) => number> = {
    newest: (a, b) => byDate(b, a),
    oldest: byDate,
    'name-asc': byName,
    'name-desc': (a, b) => byName(b, a),
    largest: (a, b) => b.size - a.size || byName(a, b),
    smallest: (a, b) => a.size - b.size || byName(a, b),
    longest: (a, b) => (b.duration || 0) - (a.duration || 0) || byName(a, b),
  };
  return result.sort(sorters[query.sort] ?? sorters.newest);
}

export function mediaFolders(media: Media[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of media) {
    if (item.folder) counts.set(item.folder, (counts.get(item.folder) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

export function mediaTags(media: Media[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, { name: string; count: number }>();
  for (const item of media) {
    for (const tag of item.tags) {
      const key = tag.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { name: tag, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function mediaTypeCounts(media: Media[]): Record<MediaTypeFilter, number> {
  const counts: Record<MediaTypeFilter, number> = { all: media.length, image: 0, video: 0, audio: 0, other: 0 };
  for (const item of media) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return counts;
}

export function splitTags(value: string): string[] {
  return value.split(',').map((tag) => tag.trim()).filter(Boolean);
}

export function readStoredChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function storeChoice(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; the choice still applies now.
  }
}
