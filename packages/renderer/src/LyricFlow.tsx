import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  LYRIC_FLOW_AREA,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  lyricFlowEasing,
  lyricFlowLayout,
  smartCanvas,
  type LyricFlowSettings,
  type LyricFlowSlot,
} from '@anthem/shared';

export interface LyricFlowBlock {
  /** Stable key (e.g. the slide's position in the service): the same element animates between slots. */
  key: string;
  text: string;
}

/**
 * Lyric Flow: current lyrics on top, upcoming lyrics below (smaller, dimmer). Changing `current`
 * animates every block to its new slot at once with the Web Animations API, using transform
 * and opacity only. A change mid-animation starts from where each block is right now, so rapid
 * advancing never stacks animations or jumps. The background is not drawn here: it stays on
 * its own layer.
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
  fontFamily?: string;
  fontWeight?: number;
  /** The slide's text color, used when the settings leave a color empty. */
  color?: string;
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
  /** contain: the 16:9 layout, letterboxed. smart: the flow uses the screen's full height and stays centered. */
  fit?: 'contain' | 'smart' | 'stretch';
}) {
  const outer = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const tints = useRef(new Map<string, HTMLDivElement>());
  const bases = useRef(new Map<string, HTMLDivElement>());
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

  useEffect(() => {
    // Web fonts change line heights: lay out again (without animating) once they load.
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsReady((value) => value + 1));
    return () => {
      alive = false;
    };
  }, [fontFamily]);

  // Blocks kept mounted: two on each side of the visible pair, so a block that is still
  // fading out (or about to rise in) is never removed mid-animation.
  const first = Math.max(0, current - 2);
  const last = Math.min(blocks.length - 1, current + 3);
  const rendered = blocks.slice(first, last + 1).map((block, offset) => ({ block, index: first + offset }));
  const currentColor = settings.currentColor || color;
  const upcomingColor = settings.upcomingColor || color;
  const tinted = currentColor.toLowerCase() !== upcomingColor.toLowerCase();
  const scale = box.width > 0 && box.height > 0 ? Math.min(box.width / SLIDE_WIDTH, box.height / SLIDE_HEIGHT) : 0;
  // Smart fit: a canvas of the screen's shape; the flow area keeps its margins and grows with it.
  const canvas = fit === 'smart' && scale > 0 ? smartCanvas(box.width, box.height) : { scale, width: SLIDE_WIDTH, height: SLIDE_HEIGHT };
  const area = {
    x: LYRIC_FLOW_AREA.x + (canvas.width - SLIDE_WIDTH) / 2,
    y: LYRIC_FLOW_AREA.y,
    width: LYRIC_FLOW_AREA.width,
    height: LYRIC_FLOW_AREA.height + (canvas.height - SLIDE_HEIGHT),
  };
  const transform =
    fit === 'stretch' && scale > 0 ? `scale(${box.width / SLIDE_WIDTH}, ${box.height / SLIDE_HEIGHT})` : `scale(${canvas.scale})`;
  const lastPlaced = useRef<{ current: number; key: string } | null>(null);

  useLayoutEffect(() => {
    if (scale <= 0) return;
    const heights = blocks.map((block) => nodes.current.get(block.key)?.offsetHeight ?? 0);
    const layout = lyricFlowLayout(heights, current, settings, area);
    const slotFor = (index: number): LyricFlowSlot =>
      layout.get(index) ??
      (index < current
        ? { slot: -2, y: area.y - 400 - (heights[index] ?? 0), scale: 1, opacity: 0, upcomingTint: 0 }
        : { slot: 3, y: canvas.height + 200, scale: settings.upcomingSize / settings.currentSize, opacity: 0, upcomingTint: 1 });
    const step = `${current}|${blocks.map((block) => block.key).join(',')}`;
    // Animate only real navigation (not re-renders, resizes or font loads).
    const moving = animate && settings.duration > 0 && lastPlaced.current !== null && lastPlaced.current.key !== step;
    lastPlaced.current = { current, key: step };
    const timing: KeyframeAnimationOptions = { duration: settings.duration, easing: lyricFlowEasing(settings.easing), fill: 'none' };

    for (const { block, index } of rendered) {
      const node = nodes.current.get(block.key);
      if (!node) continue;
      const target = slotFor(index);
      const transform = `translate3d(0, ${target.y}px, 0) scale(${target.scale})`;
      const opacity = String(target.opacity);
      const placed = node.dataset.placed === '1';
      // Re-renders that don't move anything (clock ticks, new props objects) leave a running
      // animation alone; only real changes cancel it.
      const targetKey = `${transform}|${opacity}|${target.upcomingTint}`;
      if (!moving && placed && node.dataset.target === targetKey) continue;
      node.dataset.target = targetKey;
      // Start from wherever the block is drawn right now (mid-animation included).
      const from = placed ? { transform: getComputedStyle(node).transform, opacity: getComputedStyle(node).opacity } : null;
      for (const running of node.getAnimations()) running.cancel();
      node.style.transform = transform;
      node.style.opacity = opacity;
      node.dataset.placed = '1';
      node.setAttribute('aria-hidden', target.slot === 0 ? 'false' : 'true');
      if (moving && from && (from.transform !== getComputedStyle(node).transform || from.opacity !== opacity)) {
        node.animate([{ transform: from.transform === 'none' ? transform : from.transform, opacity: from.opacity }, { transform, opacity }], timing);
      }
      // Current-color and upcoming-color copies crossfade (color itself never animates).
      const layers: Array<[HTMLDivElement | undefined, number]> = [
        [tints.current.get(block.key), target.upcomingTint],
        [bases.current.get(block.key), tinted ? 1 - target.upcomingTint : 1],
      ];
      for (const [layer, value] of layers) {
        if (!layer) continue;
        const layerFrom = placed ? getComputedStyle(layer).opacity : null;
        for (const running of layer.getAnimations()) running.cancel();
        layer.style.opacity = String(value);
        if (moving && layerFrom !== null && layerFrom !== String(value)) {
          layer.animate([{ opacity: layerFrom }, { opacity: String(value) }], timing);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, blocks, settings, scale, fontsReady, tinted, canvas.width, canvas.height]);

  const textStyle: CSSProperties = {
    fontFamily,
    fontWeight,
    fontSize: settings.currentSize,
    lineHeight: 1.18,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    textAlign: settings.horizontalAlign,
    textShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
  };
  const origin = settings.horizontalAlign === 'left' ? '0 0' : settings.horizontalAlign === 'right' ? '100% 0' : '50% 0';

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
          {rendered.map(({ block, index }) => (
            <div
              key={block.key}
              ref={(node) => {
                if (node) nodes.current.set(block.key, node);
                else nodes.current.delete(block.key);
              }}
              data-lyric-index={index}
              style={{
                position: 'absolute',
                left: area.x,
                top: 0,
                width: area.width,
                transformOrigin: origin,
                willChange: 'transform, opacity',
                opacity: 0,
                color: currentColor,
                ...textStyle,
              }}
            >
              <div
                ref={(node) => {
                  if (node) bases.current.set(block.key, node);
                  else bases.current.delete(block.key);
                }}
                style={{ willChange: tinted ? 'opacity' : undefined }}
              >
                {block.text}
              </div>
              {tinted ? (
                <div
                  ref={(node) => {
                    if (node) tints.current.set(block.key, node);
                    else tints.current.delete(block.key);
                  }}
                  aria-hidden="true"
                  style={{ position: 'absolute', inset: 0, color: upcomingColor, opacity: 0, willChange: 'opacity', ...textStyle, textShadow: 'none' }}
                >
                  {block.text}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
