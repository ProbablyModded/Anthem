import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import type { MediaKind, Slide, SlideElement, TemplateVariables } from '@anthem/shared';
import { SLIDE_HEIGHT, SLIDE_WIDTH, positionSectionLabel } from '@anthem/shared';
import { MediaPlaybackProvider, SlideView } from '@anthem/renderer';

type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

function nearestGuide(
  anchors: number[],
  targets: number[],
  threshold: number,
): { anchor: number; target: number } | null {
  let best: { anchor: number; target: number; distance: number } | null = null;
  for (const anchor of anchors) {
    for (const target of targets) {
      const distance = Math.abs(target - anchor);
      if (distance <= threshold && (!best || distance < best.distance)) {
        best = { anchor, target, distance };
      }
    }
  }
  return best ? { anchor: best.anchor, target: best.target } : null;
}

interface Interaction {
  mode: Handle;
  startX: number;
  startY: number;
  original: SlideElement;
}

export function SlideCanvas({
  slide,
  selectedIds,
  showGrid,
  snapToGrid,
  variables,
  onSelect,
  onChangeElement,
  onChangeElements,
  onBeginChange,
  resolveMedia,
  resolveMediaKind,
  mediaTrim,
  readOnly,
  zoom = null,
  playMotion = false,
  onScaleChange,
  onContextMenu,
  remoteSelections,
}: {
  /** Elements other editors have selected: outlined in their color with their name. */
  remoteSelections?: Array<{ elementId: string; name: string; color: string }>;
  slide: Slide;
  /** Right-click on an element (its id) or on the slide itself (null). */
  onContextMenu?: (event: React.MouseEvent, elementId: string | null) => void;
  selectedIds: string[];
  showGrid?: boolean;
  snapToGrid?: boolean;
  variables?: TemplateVariables;
  onSelect: (id: string | null, additive?: boolean) => void;
  onChangeElement: (id: string, patch: Partial<SlideElement>) => void;
  onChangeElements: (patches: Map<string, Partial<SlideElement>>) => void;
  onBeginChange: () => void;
  resolveMedia: (id: string) => string | undefined;
  resolveMediaKind: (id: string) => MediaKind | undefined;
  mediaTrim?: Record<string, { start: number; end: number }>;
  readOnly?: boolean;
  /** Canvas zoom as a fraction of the real slide size (1 = 1920px wide); null fits the stage. */
  zoom?: number | null;
  /** Play video backgrounds and element animations instead of showing a still frame (muted). */
  playMotion?: boolean;
  /** Reports the current on-screen scale (frame width / 1920), e.g. for a zoom % readout. */
  onScaleChange?: (scale: number) => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [smartGuides, setSmartGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const interactionRef = useRef<Interaction | null>(null);
  const changeRef = useRef(onChangeElement);
  const changeManyRef = useRef(onChangeElements);
  const selectRef = useRef(onSelect);
  const beginRef = useRef(onBeginChange);

  changeRef.current = onChangeElement;
  changeManyRef.current = onChangeElements;
  selectRef.current = onSelect;
  beginRef.current = onBeginChange;

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const update = () => setWidth(node.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scale = width > 0 ? width / SLIDE_WIDTH : 1;
  useEffect(() => {
    if (width > 0) onScaleChange?.(scale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale, width]);
  const snapValue = (value: number) => (snapToGrid ? Math.round(value / 10) * 10 : Math.round(value));

  const startInteraction = (event: React.PointerEvent, element: SlideElement, mode: Handle) => {
    event.preventDefault();
    event.stopPropagation();
    // Right-click selects (for the context menu) but never drags.
    if (event.button !== 0) {
      if (!selectedIds.includes(element.id)) onSelect(element.id);
      return;
    }
    if (event.shiftKey && mode === 'move') {
      onSelect(element.id, true);
      return;
    }
    const preserveSelection = mode === 'move' && selectedIds.includes(element.id);
    if (readOnly || element.locked) {
      if (!preserveSelection) onSelect(element.id);
      return;
    }
    if (!preserveSelection) onSelect(element.id);
    beginRef.current();
    setSmartGuides({ x: null, y: null });
    const movingElements =
      mode === 'move' && selectedIds.includes(element.id)
        ? slide.elements.filter((entry) => selectedIds.includes(entry.id))
        : [element];
    interactionRef.current = {
      mode,
      startX: event.clientX,
      startY: event.clientY,
      original: { ...element },
    };

    const onMove = (moveEvent: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction) return;
      const dx = (moveEvent.clientX - interaction.startX) / scale;
      const dy = (moveEvent.clientY - interaction.startY) / scale;
      const original = interaction.original;
      let x = original.x;
      let y = original.y;
      let elementWidth = original.width;
      let elementHeight = original.height;

      if (mode === 'move' && movingElements.length > 1) {
        const movingIds = new Set(movingElements.map((entry) => entry.id));
        const bounds = {
          left: Math.min(...movingElements.map((entry) => entry.x + dx)),
          right: Math.max(...movingElements.map((entry) => entry.x + entry.width + dx)),
          top: Math.min(...movingElements.map((entry) => entry.y + dy)),
          bottom: Math.max(...movingElements.map((entry) => entry.y + entry.height + dy)),
        };
        const others = slide.elements.filter((entry) => !movingIds.has(entry.id));
        const xSnap = nearestGuide(
          [bounds.left, (bounds.left + bounds.right) / 2, bounds.right],
          others.flatMap((entry) => [entry.x, entry.x + entry.width / 2, entry.x + entry.width]),
          8,
        );
        const ySnap = nearestGuide(
          [bounds.top, (bounds.top + bounds.bottom) / 2, bounds.bottom],
          others.flatMap((entry) => [entry.y, entry.y + entry.height / 2, entry.y + entry.height]),
          8,
        );
        const shiftX = xSnap ? xSnap.target - xSnap.anchor : 0;
        const shiftY = ySnap ? ySnap.target - ySnap.anchor : 0;
        setSmartGuides({ x: xSnap?.target ?? null, y: ySnap?.target ?? null });
        const patches = new Map<string, Partial<SlideElement>>();
        for (const entry of movingElements) {
          patches.set(entry.id, {
            x: snapValue(entry.x + dx + shiftX),
            y: snapValue(entry.y + dy + shiftY),
          });
        }
        changeManyRef.current(patches);
        return;
      }

      if (mode === 'move') {
        x = original.x + dx;
        y = original.y + dy;
      } else {
        if (mode.includes('e')) elementWidth = original.width + dx;
        if (mode.includes('s')) elementHeight = original.height + dy;
        if (mode.includes('w')) {
          elementWidth = original.width - dx;
          x = original.x + dx;
        }
        if (mode.includes('n')) {
          elementHeight = original.height - dy;
          y = original.y + dy;
        }
        if (elementWidth < 40) {
          if (mode.includes('w')) x = original.x + original.width - 40;
          elementWidth = 40;
        }
        if (elementHeight < 24) {
          if (mode.includes('n')) y = original.y + original.height - 24;
          elementHeight = 24;
        }
      }

      x = snapValue(x);
      y = snapValue(y);
      elementWidth = snapValue(elementWidth);
      elementHeight = snapValue(elementHeight);

      if (Math.abs(x + elementWidth / 2 - SLIDE_WIDTH / 2) < 10) x = SLIDE_WIDTH / 2 - elementWidth / 2;
      if (Math.abs(y + elementHeight / 2 - SLIDE_HEIGHT / 2) < 10) y = SLIDE_HEIGHT / 2 - elementHeight / 2;

      if (mode === 'move') {
        const others = slide.elements.filter((entry) => entry.id !== element.id);
        const xSnap = nearestGuide(
          [x, x + elementWidth / 2, x + elementWidth],
          others.flatMap((entry) => [entry.x, entry.x + entry.width / 2, entry.x + entry.width]),
          8,
        );
        const ySnap = nearestGuide(
          [y, y + elementHeight / 2, y + elementHeight],
          others.flatMap((entry) => [entry.y, entry.y + entry.height / 2, entry.y + entry.height]),
          8,
        );
        if (xSnap) x += xSnap.target - xSnap.anchor;
        if (ySnap) y += ySnap.target - ySnap.anchor;
        setSmartGuides({ x: xSnap?.target ?? null, y: ySnap?.target ?? null });
      } else {
        setSmartGuides({ x: null, y: null });
      }

      changeRef.current(element.id, { x, y, width: elementWidth, height: elementHeight });
    };

    const onUp = () => {
      interactionRef.current = null;
      setSmartGuides({ x: null, y: null });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className={zoom ? 'canvas-frame zoomed' : 'canvas-frame'}
      ref={frameRef}
      style={zoom ? { width: Math.round(SLIDE_WIDTH * zoom) } : undefined}
    >
      {/* Muted: the editor never plays sound, even for audio backgrounds. */}
      <MediaPlaybackProvider value={{ audio: false, loop: true, paused: false }}>
        <SlideView
          // Remount when motion is toggled so videos and entrance animations start from the top.
          key={playMotion ? 'motion' : 'still'}
          slide={slide}
          resolveMedia={resolveMedia}
          resolveMediaKind={resolveMediaKind}
          mediaTrim={mediaTrim}
          preview={!playMotion}
          animate={playMotion}
          showWarnings
          variables={variables}
        />
      </MediaPlaybackProvider>
      <div
        className="canvas-overlay"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onSelect(null);
        }}
        onContextMenu={(event) => {
          if (!onContextMenu) return;
          const target = (event.target as HTMLElement).closest<HTMLElement>('[data-element-id]');
          onContextMenu(event, target?.dataset.elementId ?? null);
        }}
      >
        {smartGuides.x !== null ? (
          <div className="smart-guide vertical" style={{ left: smartGuides.x * scale }} />
        ) : null}
        {smartGuides.y !== null ? (
          <div className="smart-guide horizontal" style={{ top: smartGuides.y * scale }} />
        ) : null}
        {showGrid ? (
          <div
            className="canvas-grid"
            style={{ backgroundSize: `${80 * scale}px ${80 * scale}px` }}
          />
        ) : null}
        <div className="safe-guide vertical left" />
        <div className="safe-guide vertical right" />
        <div className="safe-guide horizontal top" />
        <div className="safe-guide horizontal bottom" />
        {positionSectionLabel(slide).map((element) => {
          const selected = selectedIds.includes(element.id);
          const others = remoteSelections?.filter((entry) => entry.elementId === element.id) ?? [];
          return (
            <div
              key={element.id}
              data-element-id={element.id}
              className={`canvas-element ${selected ? 'selected' : ''} ${element.locked ? 'locked' : ''}`}
              style={{
                left: element.x * scale,
                top: element.y * scale,
                width: element.width * scale,
                height: element.height * scale,
                transform: `rotate(${element.rotation}deg)`,
              }}
              onPointerDown={(event) => startInteraction(event, element, 'move')}
            >
              {others.length > 0 && !selected ? (
                <span className="remote-selection" style={{ borderColor: others[0]!.color }}>
                  <span className="remote-selection-name" style={{ background: others[0]!.color }}>
                    {others.map((entry) => entry.name).join(', ')}
                  </span>
                </span>
              ) : null}
              {selected ? (
                <>
                  <span className="element-tag">
                    {element.type} · {Math.round(element.width)}×{Math.round(element.height)}
                  </span>
                  {!readOnly
                    ? (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as Handle[]).map((handle) => (
                        <span
                          key={handle}
                          className={`resize-handle handle-${handle}`}
                          onPointerDown={(event) => startInteraction(event, element, handle)}
                        />
                      ))
                    : null}
                </>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
