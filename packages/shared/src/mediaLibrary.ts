/**
 * Media library organization: nested folders ("Backgrounds/Christmas"), tags, type filters, search
 * and sorting. Shared by the server (which cleans folder paths), the web media library and the
 * service editor's media bank (also used inside Anthem Presenter).
 */
import type { Media, MediaKind } from './types.js';

export type MediaTypeFilter = 'all' | MediaKind | 'pdf';
export type MediaSort = 'newest' | 'oldest' | 'name-asc' | 'name-desc' | 'type' | 'largest' | 'smallest' | 'longest';

export const MEDIA_SORTS: Array<[MediaSort, string]> = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['name-asc', 'Name A–Z'],
  ['name-desc', 'Name Z–A'],
  ['type', 'Type'],
  ['largest', 'Largest first'],
  ['smallest', 'Smallest first'],
  ['longest', 'Longest first'],
];

export const MEDIA_TYPE_LABELS: Record<MediaTypeFilter, string> = {
  all: 'All',
  image: 'Images',
  video: 'Videos',
  audio: 'Audio',
  pdf: 'PDFs',
  other: 'Other',
};

export const MEDIA_TYPE_FILTERS: MediaTypeFilter[] = ['all', 'image', 'video', 'audio', 'pdf', 'other'];

/** Sentinel folder value for items that have no folder. */
export const NO_FOLDER = '\u0000none';

export const FOLDER_SEPARATOR = '/';
const MAX_FOLDER_DEPTH = 8;
const MAX_SEGMENT = 60;
export const MAX_FOLDER_PATH = 240;

/**
 * A folder path as stored: segments separated by "/", each trimmed, empty ones dropped
 * ("  Backgrounds // Christmas/ " → "Backgrounds/Christmas"). '' is no folder.
 */
export function normalizeFolderPath(value: unknown): string {
  if (typeof value !== 'string') return '';
  const segments = value
    .replace(/\\/g, FOLDER_SEPARATOR)
    .split(FOLDER_SEPARATOR)
    .map((segment) => segment.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_SEGMENT))
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .slice(0, MAX_FOLDER_DEPTH);
  let path = segments.join(FOLDER_SEPARATOR);
  while (path.length > MAX_FOLDER_PATH && segments.length > 1) {
    segments.pop();
    path = segments.join(FOLDER_SEPARATOR);
  }
  return path.slice(0, MAX_FOLDER_PATH);
}

export function folderSegments(path: string): string[] {
  return path ? path.split(FOLDER_SEPARATOR) : [];
}

export function folderName(path: string): string {
  return folderSegments(path).at(-1) ?? '';
}

export function parentFolder(path: string): string {
  return folderSegments(path).slice(0, -1).join(FOLDER_SEPARATOR);
}

export function joinFolder(parent: string, child: string): string {
  return normalizeFolderPath(parent ? `${parent}${FOLDER_SEPARATOR}${child}` : child);
}

/** Whether `path` is `folder` itself or inside it (case-insensitive). */
export function isInFolder(path: string, folder: string): boolean {
  if (!folder) return true;
  const a = path.toLowerCase();
  const b = folder.toLowerCase();
  return a === b || a.startsWith(`${b}${FOLDER_SEPARATOR}`);
}

/** The new path of `path` when folder `from` is renamed or moved to `to` (unchanged if outside it). */
export function renameFolderPath(path: string, from: string, to: string): string {
  if (!from || !isInFolder(path, from)) return path;
  return normalizeFolderPath(`${to}${path.slice(from.length)}`);
}

export interface FolderNode {
  /** The full path ("Backgrounds/Christmas"). */
  path: string;
  /** The last segment ("Christmas"). */
  name: string;
  /** Items directly in this folder. */
  own: number;
  /** Items in this folder and every folder inside it. */
  count: number;
  children: FolderNode[];
}

/** The folder tree (with the parents of every used folder), sorted by name. */
export function folderTree(media: Pick<Media, 'folder'>[]): FolderNode[] {
  const nodes = new Map<string, FolderNode>();
  const roots: FolderNode[] = [];
  const node = (path: string): FolderNode => {
    const key = path.toLowerCase();
    let found = nodes.get(key);
    if (found) return found;
    found = { path, name: folderName(path), own: 0, count: 0, children: [] };
    nodes.set(key, found);
    const parent = parentFolder(path);
    (parent ? node(parent).children : roots).push(found);
    return found;
  };
  for (const item of media) {
    const path = normalizeFolderPath(item.folder);
    if (!path) continue;
    node(path).own += 1;
    const segments = folderSegments(path);
    for (let depth = 1; depth <= segments.length; depth += 1) node(segments.slice(0, depth).join(FOLDER_SEPARATOR)).count += 1;
  }
  const sort = (list: FolderNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    for (const entry of list) sort(entry.children);
  };
  sort(roots);
  return roots;
}

/** Every folder path in the tree, parents first (for pickers). */
export function flattenFolders(tree: FolderNode[]): FolderNode[] {
  return tree.flatMap((entry) => [entry, ...flattenFolders(entry.children)]);
}

/** The folder's node in the tree, or null. */
export function findFolder(tree: FolderNode[], path: string): FolderNode | null {
  const key = path.toLowerCase();
  for (const entry of flattenFolders(tree)) if (entry.path.toLowerCase() === key) return entry;
  return null;
}

export function isPdfMedia(item: Pick<Media, 'mimeType' | 'originalName'>): boolean {
  return item.mimeType === 'application/pdf' || /\.pdf$/i.test(item.originalName);
}

/** The type an item is filtered and sorted by: its kind, with PDFs apart from other files. */
export function mediaType(item: Pick<Media, 'kind' | 'mimeType' | 'originalName'>): Exclude<MediaTypeFilter, 'all'> {
  if (item.kind === 'other' && isPdfMedia(item)) return 'pdf';
  return item.kind;
}

export interface MediaQuery {
  search: string;
  type: MediaTypeFilter;
  /** '' all, NO_FOLDER items with no folder, else a folder path. */
  folder: string;
  /** Include items in folders inside the chosen one (default true). */
  subfolders?: boolean;
  tags: string[];
  sort: MediaSort;
}

/**
 * Whether an item matches a search: every word must appear in its name, one of its tags or its
 * folder path ("christmas loop" finds "Snow loop.mp4" tagged christmas).
 */
export function mediaMatchesSearch(item: Pick<Media, 'originalName' | 'tags' | 'folder'>, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [item.originalName, item.folder, ...item.tags].join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word.replace(/^#/, '')));
}

const TYPE_ORDER: Record<Exclude<MediaTypeFilter, 'all'>, number> = { image: 0, video: 1, audio: 2, pdf: 3, other: 4 };

export function filterMedia<T extends Media>(media: T[], query: MediaQuery): T[] {
  const tags = query.tags.map((tag) => tag.toLowerCase());
  const subfolders = query.subfolders !== false;
  const result = media.filter((item) => {
    if (query.type !== 'all' && mediaType(item) !== query.type) return false;
    if (query.folder === NO_FOLDER) {
      if (item.folder) return false;
    } else if (query.folder) {
      if (subfolders ? !isInFolder(item.folder, query.folder) : item.folder.toLowerCase() !== query.folder.toLowerCase()) return false;
    }
    if (tags.length > 0) {
      const own = item.tags.map((tag) => tag.toLowerCase());
      if (!tags.every((tag) => own.includes(tag))) return false;
    }
    return mediaMatchesSearch(item, query.search);
  });
  const byName = (a: Media, b: Media) => a.originalName.localeCompare(b.originalName, undefined, { numeric: true, sensitivity: 'base' });
  const byDate = (a: Media, b: Media) => a.createdAt.localeCompare(b.createdAt);
  const sorters: Record<MediaSort, (a: Media, b: Media) => number> = {
    newest: (a, b) => byDate(b, a),
    oldest: byDate,
    'name-asc': byName,
    'name-desc': (a, b) => byName(b, a),
    type: (a, b) => TYPE_ORDER[mediaType(a)] - TYPE_ORDER[mediaType(b)] || byName(a, b),
    largest: (a, b) => b.size - a.size || byName(a, b),
    smallest: (a, b) => a.size - b.size || byName(a, b),
    longest: (a, b) => (b.duration || 0) - (a.duration || 0) || byName(a, b),
  };
  return result.sort(sorters[query.sort] ?? sorters.newest);
}

export function mediaTags(media: Pick<Media, 'tags'>[]): Array<{ name: string; count: number }> {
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
  const counts: Record<MediaTypeFilter, number> = { all: media.length, image: 0, video: 0, audio: 0, pdf: 0, other: 0 };
  for (const item of media) counts[mediaType(item)] += 1;
  return counts;
}

export function splitTags(value: string): string[] {
  return value.split(',').map((tag) => tag.trim()).filter(Boolean);
}
