import type { Slide } from './types.js';
import { mainTextElement } from './themes.js';

/**
 * Lyric Flow: a slide-change mode for lyrics. The current lyrics are shown with the upcoming
 * lyrics just below, smaller and dimmer. Advancing moves everything up as one animation: the
 * current block rises and fades out, the upcoming block grows into the current position, and the
 * following block rises in as the new preview.
 *
 * Every block is drawn with its own slide's text styling (font, size, color, shadow, outline,
 * spacing, alignment, text box position and padding), exactly like a normal slide. These settings
 * only cover motion and layout.
 *
 * This module is the pure layout logic (shared by the presenter output, stage display and the
 * web editor's preview); packages/renderer draws and animates it.
 */

export type LyricFlowEasing = 'ease-in-out' | 'ease-out' | 'ease-in' | 'linear';

export interface LyricFlowSettings {
  /** Upcoming lyrics are drawn at this fraction of their slide's size (0.3–1). */
  upcomingScale: number;
  upcomingOpacity: number;
  /** How many upcoming blocks are shown below the current one (0–2). */
  upcomingLines: number;
  /** Space between blocks, in design pixels. */
  gap: number;
  /** Animation length in ms. */
  duration: number;
  easing: LyricFlowEasing;
  /** follow: the same as the slide's main text box (top, middle or bottom). */
  verticalAlign: 'follow' | 'top' | 'middle' | 'bottom';
}

export const DEFAULT_LYRIC_FLOW: LyricFlowSettings = {
  upcomingScale: 0.75,
  upcomingOpacity: 0.45,
  upcomingLines: 1,
  gap: 56,
  duration: 500,
  easing: 'ease-in-out',
  verticalAlign: 'follow',
};

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

/**
 * Fills in defaults and clamps every field. Unknown input yields the defaults. Settings saved by
 * older versions load too: their sizes become the upcoming scale, and their font colors, sizes and
 * horizontal alignment are dropped (the slide's own text styling is used instead).
 */
export function sanitizeLyricFlow(value: unknown, base: LyricFlowSettings = DEFAULT_LYRIC_FLOW): LyricFlowSettings {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const legacyScale =
    typeof raw.upcomingSize === 'number' && typeof raw.currentSize === 'number' && raw.currentSize > 0
      ? raw.upcomingSize / raw.currentSize
      : undefined;
  return {
    upcomingScale: clamp(raw.upcomingScale ?? legacyScale, 0.3, 1, base.upcomingScale),
    upcomingOpacity: clamp(raw.upcomingOpacity, 0, 1, base.upcomingOpacity),
    upcomingLines: Math.round(clamp(raw.upcomingLines, 0, 2, base.upcomingLines)),
    gap: clamp(raw.gap, 0, 300, base.gap),
    duration: Math.round(clamp(raw.duration, 0, 3000, base.duration)),
    easing: raw.easing === 'ease-out' || raw.easing === 'ease-in' || raw.easing === 'linear' || raw.easing === 'ease-in-out' ? raw.easing : base.easing,
    verticalAlign:
      raw.verticalAlign === 'top' || raw.verticalAlign === 'bottom' || raw.verticalAlign === 'middle' || raw.verticalAlign === 'follow'
        ? raw.verticalAlign
        : base.verticalAlign,
  };
}

/** Older saved settings had sizes instead of a scale: turn them into one. */
function withLegacyScale(layer: Record<string, unknown>): Record<string, unknown> {
  if (layer.upcomingScale !== undefined) return layer;
  if (typeof layer.upcomingSize === 'number' && typeof layer.currentSize === 'number' && layer.currentSize > 0) {
    return { ...layer, upcomingScale: layer.upcomingSize / layer.currentSize };
  }
  return layer;
}

/** Merges layers of partial settings (defaults ← show ← theme), later layers winning. */
export function mergeLyricFlow(...layers: Array<Partial<LyricFlowSettings> | null | undefined>): LyricFlowSettings {
  return layers.reduce<LyricFlowSettings>(
    (settings, layer) =>
      layer ? sanitizeLyricFlow({ ...settings, ...withLegacyScale(layer as Record<string, unknown>) }, settings) : settings,
    DEFAULT_LYRIC_FLOW,
  );
}

/** The design area used when a block has no text box of its own (1920×1080 slide, with margins). */
export const LYRIC_FLOW_AREA = { x: 120, y: 90, width: 1680, height: 900 } as const;

export interface LyricFlowSlot {
  /** -1 leaving above, 0 current, 1..2 upcoming previews, 3 waiting below. */
  slot: number;
  /** Top edge in design pixels (before scaling; scale is from the block's top edge). */
  y: number;
  scale: number;
  opacity: number;
}

/**
 * Where each visible block sits for a given current index. `heights` are the blocks' heights at
 * their own slide's size (measured), so the current block and its upcoming previews are laid out
 * without overlap and aligned as a group inside `area` (the current slide's text box). Returns
 * entries for the blocks around `current`.
 */
export function lyricFlowLayout(
  heights: number[],
  current: number,
  settings: LyricFlowSettings,
  area: { y: number; height: number } = LYRIC_FLOW_AREA,
): Map<number, LyricFlowSlot> {
  const scale = settings.upcomingScale;
  const h = (index: number) => Math.max(0, heights[index] ?? 0);
  const shown = Math.max(0, Math.min(2, Math.round(settings.upcomingLines)));
  const currentHeight = h(current);
  const upcoming: number[] = [];
  for (let step = 1; step <= shown && current + step < heights.length; step += 1) upcoming.push(current + step);
  const group = currentHeight + upcoming.reduce((total, index) => total + settings.gap + h(index) * scale, 0);
  const align = settings.verticalAlign === 'follow' ? 'middle' : settings.verticalAlign;
  const top =
    align === 'top' ? area.y : align === 'bottom' ? area.y + area.height - group : area.y + Math.max(0, (area.height - group) / 2);
  // Keep the current block on screen even when the group is taller than the area.
  const currentY = Math.max(area.y - Math.max(0, group - area.height), Math.min(top, area.y + area.height - currentHeight));
  const travel = Math.max(80, settings.gap * 2);

  const result = new Map<number, LyricFlowSlot>();
  if (current - 1 >= 0) {
    result.set(current - 1, { slot: -1, y: currentY - h(current - 1) - travel, scale: 1, opacity: 0 });
  }
  if (current >= 0 && current < heights.length) {
    result.set(current, { slot: 0, y: currentY, scale: 1, opacity: 1 });
  }
  let y = currentY + currentHeight + settings.gap;
  upcoming.forEach((index, offset) => {
    result.set(index, { slot: offset + 1, y, scale, opacity: settings.upcomingOpacity });
    y += h(index) * scale + settings.gap;
  });
  const waiting = current + upcoming.length + 1;
  if (waiting < heights.length) {
    result.set(waiting, { slot: 3, y: Math.max(y, area.y + area.height) + travel * 0.25, scale, opacity: 0 });
  }
  return result;
}

/** CSS/Web Animations easing for a setting. */
export function lyricFlowEasing(easing: LyricFlowEasing): string {
  return easing === 'ease-in-out' ? 'cubic-bezier(0.45, 0, 0.25, 1)' : easing;
}

/**
 * The words Lyric Flow shows for a slide: the lyrics only. Section labels ("VERSE 1", the
 * scripture reference) are never shown in Lyric Flow, whatever the slide's label setting or
 * corner; normal Transition/Cut slides keep them.
 */
export function lyricFlowText(slide: Slide): string {
  // The largest text box that isn't the section label: the lyrics themselves.
  return mainTextElement(slide)?.text ?? '';
}

/**
 * "Follow slide": take the vertical alignment of the slide's main text box, so a top-aligned lyric
 * slide flows from the top and a bottom-aligned one from the bottom. Other settings pass through.
 */
export function resolveLyricFlowAlign(
  settings: LyricFlowSettings,
  slideAlign: 'top' | 'middle' | 'bottom' | null | undefined,
): LyricFlowSettings {
  if (settings.verticalAlign !== 'follow') return settings;
  return { ...settings, verticalAlign: slideAlign ?? 'middle' };
}

/** The vertical alignment of a slide's main text box (what "Follow slide" uses). */
export function slideTextAlign(slide: Slide | null | undefined): 'top' | 'middle' | 'bottom' | null {
  return (slide ? mainTextElement(slide)?.verticalAlign : null) ?? null;
}
