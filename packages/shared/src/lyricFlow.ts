import type { Slide } from './types.js';
import { mainTextElement } from './themes.js';

/**
 * Lyric Flow: a slide-change mode for lyrics. Two blocks are on screen at once: the current
 * lyrics on top at full size, the upcoming lyrics just below, smaller and dimmer. Advancing
 * moves everything up as one animation: the current block rises and fades out, the upcoming
 * block grows into the current position, and the following block rises in as the new preview.
 *
 * This module is the pure layout logic (shared by the presenter output, stage display and the
 * web editor's preview); packages/renderer draws and animates it.
 */

export type LyricFlowEasing = 'ease-in-out' | 'ease-out' | 'ease-in' | 'linear';

export interface LyricFlowSettings {
  /** Current lyric font size in 1920×1080 design pixels. */
  currentSize: number;
  /** Current lyric color; empty = the slide's own text color. */
  currentColor: string;
  currentOpacity: number;
  /** Upcoming lyric font size in design pixels (drawn as a scaled copy, so line breaks match). */
  upcomingSize: number;
  upcomingColor: string;
  upcomingOpacity: number;
  /** Space between the current and upcoming blocks, in design pixels. */
  gap: number;
  /** Animation length in ms. */
  duration: number;
  easing: LyricFlowEasing;
  horizontalAlign: 'left' | 'center' | 'right';
  /** follow: the same as the slide's main text box (top, middle or bottom). */
  verticalAlign: 'follow' | 'top' | 'middle' | 'bottom';
}

export const DEFAULT_LYRIC_FLOW: LyricFlowSettings = {
  currentSize: 76,
  currentColor: '',
  currentOpacity: 1,
  upcomingSize: 57,
  upcomingColor: '',
  upcomingOpacity: 0.45,
  gap: 56,
  duration: 500,
  easing: 'ease-in-out',
  horizontalAlign: 'center',
  verticalAlign: 'follow',
};

const HEX_OR_EMPTY = /^(#[0-9a-f]{3,8})?$/i;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

/** Fills in defaults and clamps every field. Unknown input yields the defaults. */
export function sanitizeLyricFlow(value: unknown, base: LyricFlowSettings = DEFAULT_LYRIC_FLOW): LyricFlowSettings {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const color = (input: unknown, fallback: string) => (typeof input === 'string' && HEX_OR_EMPTY.test(input.trim()) ? input.trim() : fallback);
  const currentSize = clamp(raw.currentSize, 24, 200, base.currentSize);
  return {
    currentSize,
    currentColor: color(raw.currentColor, base.currentColor),
    currentOpacity: clamp(raw.currentOpacity, 0.1, 1, base.currentOpacity),
    upcomingSize: clamp(raw.upcomingSize, 12, currentSize, Math.min(base.upcomingSize, currentSize)),
    upcomingColor: color(raw.upcomingColor, base.upcomingColor),
    upcomingOpacity: clamp(raw.upcomingOpacity, 0, 1, base.upcomingOpacity),
    gap: clamp(raw.gap, 0, 300, base.gap),
    duration: Math.round(clamp(raw.duration, 0, 3000, base.duration)),
    easing: raw.easing === 'ease-out' || raw.easing === 'ease-in' || raw.easing === 'linear' || raw.easing === 'ease-in-out' ? raw.easing : base.easing,
    horizontalAlign: raw.horizontalAlign === 'left' || raw.horizontalAlign === 'right' || raw.horizontalAlign === 'center' ? raw.horizontalAlign : base.horizontalAlign,
    verticalAlign:
      raw.verticalAlign === 'top' || raw.verticalAlign === 'bottom' || raw.verticalAlign === 'middle' || raw.verticalAlign === 'follow'
        ? raw.verticalAlign
        : base.verticalAlign,
  };
}

/** Merges layers of partial settings (defaults ← show ← theme), later layers winning. */
export function mergeLyricFlow(...layers: Array<Partial<LyricFlowSettings> | null | undefined>): LyricFlowSettings {
  return layers.reduce<LyricFlowSettings>((settings, layer) => (layer ? sanitizeLyricFlow({ ...settings, ...layer }, settings) : settings), DEFAULT_LYRIC_FLOW);
}

/** The design area the blocks live in (1920×1080 slide, with margins). */
export const LYRIC_FLOW_AREA = { x: 120, y: 90, width: 1680, height: 900 } as const;

export interface LyricFlowSlot {
  /** -1 leaving above, 0 current, 1 upcoming preview, 2 waiting below. */
  slot: number;
  /** Top edge in design pixels (before scaling; scale is from the block's top edge). */
  y: number;
  scale: number;
  opacity: number;
  /** 0 = drawn in the current color, 1 = in the upcoming color (crossfaded). */
  upcomingTint: number;
}

/**
 * Where each visible block sits for a given current index. `heights` are the blocks' heights
 * at the current size (measured), so the pair is laid out without overlap and centered (or
 * top/bottom aligned) as a group. Returns entries for slots -1..2 that exist.
 */
export function lyricFlowLayout(
  heights: number[],
  current: number,
  settings: LyricFlowSettings,
  area: { y: number; height: number } = LYRIC_FLOW_AREA,
): Map<number, LyricFlowSlot> {
  const scale = settings.upcomingSize / settings.currentSize;
  const h = (index: number) => Math.max(0, heights[index] ?? 0);
  const currentHeight = h(current);
  const nextHeight = current + 1 < heights.length ? h(current + 1) * scale : 0;
  const group = currentHeight + (nextHeight > 0 ? settings.gap + nextHeight : 0);
  const top =
    settings.verticalAlign === 'top'
      ? area.y
      : settings.verticalAlign === 'bottom'
        ? area.y + area.height - group
        : area.y + Math.max(0, (area.height - group) / 2);
  // Keep the current block on screen even when the pair is taller than the area.
  const currentY = Math.max(area.y - Math.max(0, group - area.height), Math.min(top, area.y + area.height - currentHeight));
  const nextY = currentY + currentHeight + settings.gap;
  const followingY = nextY + nextHeight + settings.gap;
  const travel = Math.max(80, settings.gap * 2);

  const result = new Map<number, LyricFlowSlot>();
  if (current - 1 >= 0) {
    result.set(current - 1, { slot: -1, y: currentY - h(current - 1) - travel, scale: 1, opacity: 0, upcomingTint: 0 });
  }
  if (current >= 0 && current < heights.length) {
    result.set(current, { slot: 0, y: currentY, scale: 1, opacity: settings.currentOpacity, upcomingTint: 0 });
  }
  if (current + 1 < heights.length) {
    result.set(current + 1, { slot: 1, y: nextY, scale, opacity: settings.upcomingOpacity, upcomingTint: 1 });
  }
  if (current + 2 < heights.length) {
    result.set(current + 2, { slot: 2, y: Math.max(followingY, area.y + area.height) + travel * 0.25, scale, opacity: 0, upcomingTint: 1 });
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
