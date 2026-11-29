import type { Media, MediaKind } from './types.js';

/**
 * Backgrounds that ship with Anthem (apps/web/public/backgrounds), so a fresh install
 * has motion loops and stills to use. They are static files, not media-library rows:
 * a slide uses one by its id (`builtin-…`) like any other media id.
 * - web/server: served at /backgrounds/<file> (in apps/web/dist)
 * - presenter: bundled in web-dist/backgrounds and served by its local asset server
 * - TV signage (Android WebView): `tvFile`, a 4K H.264 copy, since VP9 4K decode is not guaranteed there
 */
export interface BuiltInBackground {
  id: string;
  name: string;
  kind: Extract<MediaKind, 'image' | 'video'>;
  /** Full-quality file: 4K VP9 WebM (lossless remux) for motion, the original PNG for stills. */
  file: string;
  /** 640px JPG poster/thumbnail. */
  poster: string;
  /** 4K H.264 MP4 for players without VP9 4K (Android TV). */
  tvFile?: string;
  width: number;
  height: number;
  /** Seconds (motion loops). */
  duration: number;
  size: number;
}

export const BUILT_IN_BACKGROUND_PREFIX = 'builtin-';
export const BUILT_IN_BACKGROUNDS_PATH = '/backgrounds';

const motion = (slug: string, name: string, duration: number, size: number): BuiltInBackground => ({
  id: `${BUILT_IN_BACKGROUND_PREFIX}${slug}`,
  name,
  kind: 'video',
  file: `${slug}.webm`,
  poster: `${slug}.jpg`,
  tvFile: `tv/${slug}.mp4`,
  width: 3840,
  height: 2160,
  duration,
  size,
});

const still = (slug: string, name: string, size: number): BuiltInBackground => ({
  id: `${BUILT_IN_BACKGROUND_PREFIX}${slug}`,
  name,
  kind: 'image',
  file: `${slug}.png`,
  poster: `${slug}.jpg`,
  width: 1672,
  height: 941,
  duration: 0,
  size,
});

export const BUILT_IN_BACKGROUNDS: BuiltInBackground[] = [
  motion('rainbow-stripes-45', 'Rainbow Stripes (Diagonal)', 75, 31_815_201),
  motion('rainbow-stripes-vertical', 'Rainbow Stripes (Vertical)', 50.1, 29_237_988),
  motion('colorful-silk', 'Colorful Silk', 75, 23_324_942),
  motion('colorful-cloud', 'Colorful Clouds', 75, 20_130_314),
  motion('colorful-loop', 'Colorful Loop', 76.1, 25_403_101),
  still('luminous-geometric-chevron-gradient', 'Luminous Geometric Chevron Gradient', 1_912_234),
  still('dreamy-navy-and-magenta-bokeh-gradient', 'Dreamy Navy and Magenta Bokeh Gradient', 1_561_776),
  still('misty-mountain-dawn-in-blue-and-lavender', 'Misty Mountain Dawn in Blue and Lavender', 1_500_502),
  still('pastel-sunrise-over-calm-seas', 'Pastel Sunrise Over Calm Seas', 1_817_906),
  still('sunlit-woodland-path-through-mist', 'Sunlit Woodland Path Through Mist', 2_640_962),
  still('ethereal-blue-and-amber-waves', 'Ethereal Blue and Amber Waves', 1_611_772),
];

export function isBuiltInBackgroundId(mediaId: string | null | undefined): boolean {
  return typeof mediaId === 'string' && mediaId.startsWith(BUILT_IN_BACKGROUND_PREFIX);
}

export function findBuiltInBackground(mediaId: string | null | undefined): BuiltInBackground | undefined {
  return isBuiltInBackgroundId(mediaId) ? BUILT_IN_BACKGROUNDS.find((background) => background.id === mediaId) : undefined;
}

/** URL of a built-in background's file (or poster) under `base` (default: the web app's /backgrounds). */
export function builtInBackgroundUrl(
  mediaId: string,
  options: { base?: string; poster?: boolean; tv?: boolean } = {},
): string | undefined {
  const background = findBuiltInBackground(mediaId);
  if (!background) return undefined;
  const file = options.poster ? background.poster : options.tv && background.tvFile ? background.tvFile : background.file;
  return `${options.base ?? BUILT_IN_BACKGROUNDS_PATH}/${file}`;
}

/** Built-in backgrounds shaped like media-library items, for pickers and resolvers. */
export function builtInBackgroundMedia(): Media[] {
  return BUILT_IN_BACKGROUNDS.map((background) => ({
    id: background.id,
    filename: background.file,
    originalName: background.name,
    mimeType: background.kind === 'video' ? 'video/webm' : 'image/png',
    kind: background.kind,
    size: background.size,
    width: background.width,
    height: background.height,
    duration: background.duration,
    status: 'ready',
    error: null,
    thumbFilename: background.poster,
    tags: ['built-in'],
    folder: 'Built-in',
    trimStart: 0,
    trimEnd: 0,
    hasAlpha: false,
    createdAt: '2026-11-28T00:00:00.000Z',
  }));
}
