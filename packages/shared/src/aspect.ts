import { SLIDE_HEIGHT, SLIDE_WIDTH } from './defaults.js';

/** The shape of a screen. Auto uses the screen's own resolution. */
export type ScreenAspect = 'auto' | '16:9' | '16:10' | '4:3';
/**
 * How 16:9 slides are drawn on a screen of another shape.
 * - smart: the background covers the screen (center crop) and slide content is laid out on a canvas of
 *   the screen's shape, each text box kept at the same relative place (centered stays centered, a
 *   top-left label stays top-left) at the same size, so text is never stretched or clipped.
 * - letterbox: the whole 16:9 slide, background included, with black bars.
 * - stretch: the 16:9 slide stretched to fill the screen (distorts text).
 */
export type ScreenFit = 'smart' | 'letterbox' | 'stretch';

export const SCREEN_ASPECT_OPTIONS: Array<{ value: ScreenAspect; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: '16:9', label: '16:9' },
  { value: '16:10', label: '16:10' },
  { value: '4:3', label: '4:3' },
];

export const SCREEN_FIT_OPTIONS: Array<{ value: ScreenFit; label: string; hint: string }> = [
  { value: 'smart', label: 'Smart', hint: 'Background fills the screen; text keeps its size and place, never stretched or cut off.' },
  { value: 'letterbox', label: 'Letterbox', hint: 'The 16:9 slide as designed, with black bars.' },
  { value: 'stretch', label: 'Stretch', hint: 'Stretch the 16:9 slide to fill the screen (distorts text).' },
];

const RATIOS: Record<Exclude<ScreenAspect, 'auto'>, number> = { '16:9': 16 / 9, '16:10': 16 / 10, '4:3': 4 / 3 };

export function isScreenAspect(value: unknown): value is ScreenAspect {
  return value === 'auto' || value === '16:9' || value === '16:10' || value === '4:3';
}

export function isScreenFit(value: unknown): value is ScreenFit {
  return value === 'smart' || value === 'letterbox' || value === 'stretch';
}

/** Width ÷ height for a setting; Auto is the screen's own shape. */
export function aspectRatioOf(aspect: ScreenAspect, width: number, height: number): number {
  if (aspect !== 'auto') return RATIOS[aspect];
  return width > 0 && height > 0 ? width / height : SLIDE_WIDTH / SLIDE_HEIGHT;
}

/** The named shape closest to a resolution ("16:10" for 1920×1200), for showing what Auto found. */
export function nearestAspect(width: number, height: number): Exclude<ScreenAspect, 'auto'> {
  const ratio = width > 0 && height > 0 ? width / height : 16 / 9;
  let best: Exclude<ScreenAspect, 'auto'> = '16:9';
  for (const [name, value] of Object.entries(RATIOS) as Array<[Exclude<ScreenAspect, 'auto'>, number]>) {
    if (Math.abs(value - ratio) < Math.abs(RATIOS[best] - ratio)) best = name;
  }
  return best;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The largest box of a shape that fits in an area, centered. */
export function containBox(areaWidth: number, areaHeight: number, ratio: number): Box {
  if (areaWidth <= 0 || areaHeight <= 0 || !(ratio > 0)) return { left: 0, top: 0, width: 0, height: 0 };
  const width = Math.min(areaWidth, areaHeight * ratio);
  const height = width / ratio;
  return { left: (areaWidth - width) / 2, top: (areaHeight - height) / 2, width, height };
}

/**
 * Smart fit: the slide canvas for a screen. Slides are designed at 1920×1080; on another shape the
 * canvas grows in one direction only (1920×1440 for 4:3, 1920×1200 for 16:10, wider for ultrawide),
 * and is drawn at one uniform scale, so text sizes keep their proportions.
 */
export function smartCanvas(width: number, height: number): { scale: number; width: number; height: number } {
  if (width <= 0 || height <= 0) return { scale: 0, width: SLIDE_WIDTH, height: SLIDE_HEIGHT };
  const scale = Math.min(width / SLIDE_WIDTH, height / SLIDE_HEIGHT);
  return { scale, width: width / scale, height: height / scale };
}

function anchorAxis(position: number, size: number, designed: number, canvas: number): number {
  const extra = canvas - designed;
  if (extra === 0) return position;
  const free = designed - size;
  if (free <= 0) return position + extra / 2; // Wider than the slide: keep it centered.
  if (position <= 0) return position; // Hanging off the start edge: stays pinned there.
  if (position >= free) return position + extra; // Hanging off the end edge: stays pinned there.
  // Keep the same share of free space on each side: centered stays centered, near an edge stays near it.
  return position + extra * (position / free);
}

/** Where a box designed on the 1920×1080 slide goes on a smart canvas of another shape. */
export function anchorBox(
  box: { x: number; y: number; width: number; height: number },
  canvasWidth: number,
  canvasHeight: number,
): { x: number; y: number } {
  return {
    x: anchorAxis(box.x, box.width, SLIDE_WIDTH, canvasWidth),
    y: anchorAxis(box.y, box.height, SLIDE_HEIGHT, canvasHeight),
  };
}
