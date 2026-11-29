import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  LYRIC_FLOW_AREA,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  anchorBox,
  createTextElement,
  lyricFlowEasing,
  lyricFlowLayout,
  smartCanvas,
  type LyricFlowSettings,
  type LyricFlowSlot,
  type TextElement,
} from '@anthem/shared';
import { textElementCss } from './textStyle';

export interface LyricFlowBlock {
  /** Stable key (e.g. the slide's position in the service): the same element animates between slots. */
  key: string;
  text: string;
  /**
   * The slide's lyric text box. The block is drawn with its styling (font, size, color, shadow,
   * outline, spacing, alignment) inside its box's horizontal position and padding, exactly like the
   * slide. Blocks from different slides keep their own look while they move.
   */
  element?: TextElement | null;
}

/**
 * Lyric Flow: current lyrics with the upcoming lyrics below (smaller, dimmer). Changing `current`
 * animates every block to its new slot at once with the Web Animations API, using transform and
 * opacity only. A change mid-animation starts from where each block is right now, so rapid
 * advancing never stacks animations or jumps. The background is not drawn here: it stays on its
 * own layer. The settings only cover motion and layout; the look comes from each slide.
 */
export function LyricFlowView({
  blocks,
  current,
  settings,
  fontFamily = '"Segoe UI", system-ui, sans-serif',
  fontWeight = 700,
  color = '#ffffff',
  animate = true,
  className,
  style,
  fit = 'contain',
}: {
  blocks: LyricFlowBlock[];
  current: number;
  settings: LyricFlowSettings;
  /** Look for blocks without a text box of their own (e.g. the stage display). */
  fontFamily?: string;
  fontWeight?: number;
  color?: string;
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
  /** contain: the 16:9 layout, letterboxed. smart: the screen's shape, boxes anchored like slides. */
  fit?: 'contain' | 'smart' | 'stretch';
}) {
  const outer = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const [fontsReady, setFontsReady] = useState(0);

  useLayoutEffect(() => {
    const element = outer.current;
    if (!element) return;
    const update = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fontKey = blocks.map((block) => block.element?.fontFamily ?? fontFamily).join('|');
  useEffect(() => {
    // Web fonts change line heights: lay out again (without animating) once they load.
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsReady((value) => value + 1));
    return () => {
      alive = false;
    };
  }, [fontKey]);

  // Blocks kept mounted: a few on each side of the visible ones, so a block that is still fading
  // out (or about to rise in) is never removed mid-animation.
  const first = Math.max(0, current - 2);
  const last = Math.min(blocks.length - 1, current + 4);
  const rendered = blocks.slice(first, last + 1).map((block, offset) => ({ block, index: first + offset }));
  const scale = box.width > 0 && box.height > 0 ? Math.min(box.width / SLIDE_WIDTH, box.height / SLIDE_HEIGHT) : 0;
  const canvas = fit === 'smart' && scale > 0 ? smartCanvas(box.width, box.height) : { scale, width: SLIDE_WIDTH, height: SLIDE_HEIGHT };
  const transform =
    fit === 'stretch' && scale > 0 ? `scale(${box.width / SLIDE_WIDTH}, ${box.height / SLIDE_HEIGHT})` : `scale(${canvas.scale})`;

  // Each block's text box, placed on the canvas the same way a slide places it.
  const fallback = createTextElement({
    x: LYRIC_FLOW_AREA.x,
    y: LYRIC_FLOW_AREA.y,
    width: LYRIC_FLOW_AREA.width,
    height: LYRIC_FLOW_AREA.height,
    fontFamily,
    fontWeight,
    color,
    fontSize: 76,
    lineHeight: 1.18,
    align: 'center',
    padding: 0,
    shadow: { x: 0, y: 4, blur: 16, color: 'rgba(0, 0, 0, 0.45)' },
  });
  const boxFor = (block: LyricFlowBlock): TextElement => {
    const element = block.element ?? fallback;
    return fit === 'smart' && (canvas.width !== SLIDE_WIDTH || canvas.height !== SLIDE_HEIGHT)
      ? { ...element, ...anchorBox(element, canvas.width, canvas.height) }
      : element;
  };
  // The current slide's text box is where the group lines up (top, middle or bottom of it).
  const currentBox = boxFor(blocks[current] ?? { key: '', text: '' });
  const area = { y: currentBox.y + currentBox.padding, height: Math.max(0, currentBox.height - currentBox.padding * 2) };
  const lastPlaced = useRef<{ current: number; key: string } | null>(null);
  const layoutKey = rendered.map(({ block }) => `${block.key}:${JSON.stringify(block.element ?? null)}`).join(',');

  useLayoutEffect(() => {
    if (scale <= 0) return;
    const heights = blocks.map((block) => nodes.current.get(block.key)?.offsetHeight ?? 0);
    const layout = lyricFlowLayout(heights, current, settings, area);
    const slotFor = (index: number): LyricFlowSlot =>
      layout.get(index) ??
      (index < current
        ? { slot: -2, y: area.y - 400 - (heights[index] ?? 0), scale: 1, opacity: 0 }
        : { slot: 4, y: canvas.height + 200, scale: settings.upcomingScale, opacity: 0 });
    const step = `${current}|${blocks.map((block) => block.key).join(',')}`;
    // Animate only real navigation (not re-renders, resizes or font loads).
    const moving = animate && settings.duration > 0 && lastPlaced.current !== null && lastPlaced.current.key !== step;
    lastPlaced.current = { current, key: step };
    const timing: KeyframeAnimationOptions = { duration: settings.duration, easing: lyricFlowEasing(settings.easing), fill: 'none' };

    for (const { block, index } of rendered) {
      const node = nodes.current.get(block.key);
      if (!node) continue;
      const target = slotFor(index);
      const blockTransform = `translate3d(0, ${target.y}px, 0) scale(${target.scale})`;
      const opacity = String(target.opacity * (block.element?.opacity ?? 1));
      const placed = node.dataset.placed === '1';
      // Re-renders that don't move anything (clock ticks, new props objects) leave a running
      // animation alone; only real changes cancel it.
      const targetKey = `${blockTransform}|${opacity}`;
      if (!moving && placed && node.dataset.target === targetKey) continue;
      node.dataset.target = targetKey;
      // Start from wherever the block is drawn right now (mid-animation included).
      const from = placed ? { transform: getComputedStyle(node).transform, opacity: getComputedStyle(node).opacity } : null;
      for (const running of node.getAnimations()) running.cancel();
      node.style.transform = blockTransform;
      node.style.opacity = opacity;
      node.dataset.placed = '1';
      node.dataset.slot = String(target.slot);
      node.setAttribute('aria-hidden', target.slot === 0 ? 'false' : 'true');
      if (moving && from && (from.transform !== getComputedStyle(node).transform || from.opacity !== opacity)) {
        node.animate([{ transform: from.transform === 'none' ? blockTransform : from.transform, opacity: from.opacity }, { transform: blockTransform, opacity }], timing);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, blocks, settings, scale, fontsReady, canvas.width, canvas.height, layoutKey]);

  return (
    <div
      ref={outer}
      className={className}
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', ...style }}
      data-lyric-flow=""
    >
      {scale > 0 ? (
        <div
          style={{
            position: 'absolute',
            left: fit === 'contain' ? (box.width - SLIDE_WIDTH * scale) / 2 : 0,
            top: fit === 'contain' ? (box.height - SLIDE_HEIGHT * scale) / 2 : 0,
            width: canvas.width,
            height: canvas.height,
            transform,
            transformOrigin: '0 0',
          }}
        >
          {rendered.map(({ block, index }) => {
            const element = boxFor(block);
            const origin = element.align === 'left' ? '0 0' : element.align === 'right' ? '100% 0' : '50% 0';
            return (
              <div
                key={block.key}
                ref={(node) => {
                  if (node) nodes.current.set(block.key, node);
                  else nodes.current.delete(block.key);
                }}
                data-lyric-index={index}
                style={{
                  position: 'absolute',
                  left: element.x + element.padding,
                  top: 0,
                  width: Math.max(0, element.width - element.padding * 2),
                  transformOrigin: origin,
                  willChange: 'transform, opacity',
                  opacity: 0,
                  mixBlendMode: element.blendMode && element.blendMode !== 'normal' ? element.blendMode : undefined,
                  ...textElementCss(element, element.fontSize),
                }}
              >
                {block.text}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
