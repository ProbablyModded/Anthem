import { BUILT_IN_BACKGROUNDS } from '@anthem/shared';
import type { ContextMenuEntry } from './ContextMenu';

/**
 * Recently used backgrounds (built-in and library media ids), newest first, kept per device in
 * localStorage. Every way of setting a background records it, so right-click menus can offer
 * the ones you just used.
 */
const RECENT_KEY = 'anthem.recentBackgrounds';
const RECENT_MAX = 12;

export function recentBackgroundIds(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberBackground(mediaId: string | null | undefined): void {
  if (!mediaId) return;
  try {
    const next = [mediaId, ...recentBackgroundIds().filter((id) => id !== mediaId)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

export interface BackgroundChoice {
  id: string;
  name: string;
  kind: 'image' | 'video';
  /** Small preview image URL, if there is one. */
  thumb?: string;
}

function thumbIcon(choice: BackgroundChoice) {
  return choice.thumb ? (
    <img src={choice.thumb} alt="" style={{ width: 22, height: 13, objectFit: 'cover', borderRadius: 2, display: 'block' }} />
  ) : (
    <span style={{ fontSize: 10 }}>{choice.kind === 'video' ? '▶' : '▣'}</span>
  );
}

/**
 * The background part of a cue menu: the 5 most recently used backgrounds (that this screen
 * can show) with thumbnails, then Built-in motion / Built-in images, then any extra entries
 * (e.g. "From the media library…").
 */
export function backgroundMenuEntries(options: {
  /** Resolves an id to a choice this screen can use (null when it can't, e.g. media not cached). */
  describe: (mediaId: string) => BackgroundChoice | null;
  /** Thumbnail for a built-in background. */
  builtInThumb: (mediaId: string) => string | undefined;
  onPick: (choice: BackgroundChoice) => void;
  extra?: ContextMenuEntry[];
}): ContextMenuEntry[] {
  const pick = (choice: BackgroundChoice) => {
    rememberBackground(choice.id);
    options.onPick(choice);
  };
  const recents = recentBackgroundIds()
    .map((id) => options.describe(id))
    .filter((choice): choice is BackgroundChoice => Boolean(choice))
    .slice(0, 5);
  const builtIn = (kind: 'image' | 'video'): ContextMenuEntry[] =>
    BUILT_IN_BACKGROUNDS.filter((background) => background.kind === kind).map((background) => {
      const choice: BackgroundChoice = { id: background.id, name: background.name, kind: background.kind, thumb: options.builtInThumb(background.id) };
      return { label: choice.name, icon: thumbIcon(choice), onSelect: () => pick(choice) };
    });
  return [
    ...(recents.length > 0
      ? ([{ heading: 'Recent' }, ...recents.map((choice) => ({ label: choice.name, hint: choice.kind === 'video' ? 'motion' : undefined, icon: thumbIcon(choice), onSelect: () => pick(choice) })), 'separator'] as ContextMenuEntry[])
      : []),
    { label: 'Built-in motion', submenu: builtIn('video') },
    { label: 'Built-in images', submenu: builtIn('image') },
    ...(options.extra ?? []),
  ];
}
