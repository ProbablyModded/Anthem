import type * as React from 'react';

export interface LyricBlock {
  /** Stable key (the slide's position in the service) so blocks glide between slots. */
  key: string;
  text: string;
}

/**
 * Proclaim-style lyric scrolling: the current lyric sits near the top, large
 * and bright; the next lyrics wait below, smaller and dimmer. Advancing glides
 * everything up so the next lyric magnifies and brightens into place.
 *
 * Every block lives in a "slot" (−1 above the screen, 0 current, 1 and 2
 * upcoming, 3 below the screen). Changing the current index moves each block
 * to a new slot, and CSS transitions animate the move.
 */
export function LyricScroll({
  blocks,
  current,
  fontFamily = 'system-ui, sans-serif',
  color = '#ffffff',
  align = 'center',
  scale = 1,
  className = '',
}: {
  blocks: LyricBlock[];
  current: number;
  fontFamily?: string;
  color?: string;
  align?: 'left' | 'center' | 'right';
  /** Multiplies the base text size (for the presenter's Text size %). */
  scale?: number;
  className?: string;
}) {
  const visible = blocks
    .map((block, index) => ({ block, slot: index - current }))
    // Keep one block on each side off-screen so it can animate in and out.
    .filter((entry) => entry.slot >= -1 && entry.slot <= 3);

  return (
    <div
      className={`lyric-scroll align-${align} ${className}`}
      style={{ fontFamily, color, ['--lyric-scale' as string]: String(scale) } as React.CSSProperties}
    >
      {visible.map(({ block, slot }) => (
        <div key={block.key} className={`lyric-block slot-${slot < 0 ? 'prev' : slot}`} aria-hidden={slot !== 0}>
          {block.text}
        </div>
      ))}
    </div>
  );
}
