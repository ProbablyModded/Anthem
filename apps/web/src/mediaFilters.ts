import type { Media } from '@anthem/shared';
import { flattenFolders, folderTree } from '@anthem/shared';

// Filtering, folders, tags and sorting live in @anthem/shared (mediaLibrary.ts), shared with the
// service editor's media bank.
export {
  MEDIA_SORTS,
  MEDIA_TYPE_FILTERS,
  MEDIA_TYPE_LABELS,
  NO_FOLDER,
  filterMedia,
  mediaTags,
  mediaTypeCounts,
  splitTags,
  type MediaQuery,
  type MediaSort,
  type MediaTypeFilter,
} from '@anthem/shared';

/** Every folder (parents included) by full path, e.g. "Backgrounds", "Backgrounds/Christmas". */
export function mediaFolders(media: Media[]): Array<{ name: string; count: number; depth: number }> {
  return flattenFolders(folderTree(media)).map((node) => ({ name: node.path, count: node.count, depth: node.path.split('/').length - 1 }));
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
