import { PersonAvatar } from '../components/PersonAvatar';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronLeft, ChevronRight, Copy, Plus, Trash2 } from 'lucide-react';
import type { MediaKind, Slide } from '@anthem/shared';
import { SlideThumbnail } from '@anthem/renderer';
import { groupColor, groupShortLabel } from '@anthem/shared';
import { useSectionColors } from '../sectionColors';

const THUMB_MIN = 90;
const THUMB_MAX = 360;
const THUMB_DEFAULT = 132;
const THUMB_KEY = 'anthem.web.filmstripThumb';

function readThumbWidth(): number {
  try {
    const value = Number(localStorage.getItem(THUMB_KEY));
    if (Number.isFinite(value) && value >= THUMB_MIN && value <= THUMB_MAX) return value;
  } catch {
    // Storage unavailable: use the default size.
  }
  return THUMB_DEFAULT;
}

export function Filmstrip({
  slides,
  backgroundCues,
  selectedId,
  readOnly,
  onSelect,
  onAdd,
  onDuplicate,
  onDelete,
  onMove,
  onDropMedia,
  resolveMedia,
  resolveMediaKind,
  onSlideContextMenu,
  people,
}: {
  /** Other editors on each slide (by slide id), shown as avatars on the thumbnail. */
  people?: Record<string, Array<{ id: string; name: string }>>;
  slides: Slide[];
  /** Per slide: 'cue' starts a new background, 'inherited' carries the current one. */
  backgroundCues?: Array<'cue' | 'inherited' | null>;
  selectedId: string | null;
  readOnly?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onDropMedia?: (slideId: string, mediaId: string) => void;
  resolveMedia: (id: string) => string | undefined;
  resolveMediaKind: (id: string) => MediaKind | undefined;
  onSlideContextMenu?: (event: ReactMouseEvent, slideId: string) => void;
}) {
  // Re-renders when section colors change; right-click a section label to recolor it.
  const sectionColors = useSectionColors();
  const index = slides.findIndex((slide) => slide.id === selectedId);
  const [thumbWidth, setThumbWidth] = useState<number>(readThumbWidth);
  const drag = useRef<{ startY: number; startWidth: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(THUMB_KEY, String(thumbWidth));
    } catch {
      // Not saved; the size still applies for this session.
    }
  }, [thumbWidth]);

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, startWidth: thumbWidth };
  }

  function onResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    // Dragging the top edge up makes the strip (and its thumbnails) taller.
    const deltaHeight = drag.current.startY - event.clientY;
    const next = drag.current.startWidth + (deltaHeight * 16) / 9;
    setThumbWidth(Math.round(Math.max(THUMB_MIN, Math.min(THUMB_MAX, next))));
  }

  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return (
    <div className="filmstrip" style={{ ['--filmstrip-thumb' as string]: `${thumbWidth}px` }}>
      <div
        className="filmstrip-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize slide strip"
        aria-valuemin={THUMB_MIN}
        aria-valuemax={THUMB_MAX}
        aria-valuenow={thumbWidth}
        tabIndex={0}
        title="Drag to resize the slide strip. Double-click to reset."
        onPointerDown={startResize}
        onPointerMove={onResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={() => setThumbWidth(THUMB_DEFAULT)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp') setThumbWidth((value) => Math.min(THUMB_MAX, value + 16));
          if (event.key === 'ArrowDown') setThumbWidth((value) => Math.max(THUMB_MIN, value - 16));
        }}
      />
      <div className="filmstrip-toolbar">
        <div className="filmstrip-label">
          <strong>Slides</strong>
          <span>{slides.length}</span>
        </div>
        <div className="button-row">
          <button type="button" className="icon-button" title="Move left" onClick={() => onMove(-1)} disabled={readOnly || index <= 0}>
            <ChevronLeft size={15} />
          </button>
          <button type="button" className="icon-button" title="Move right" onClick={() => onMove(1)} disabled={readOnly || index < 0 || index >= slides.length - 1}>
            <ChevronRight size={15} />
          </button>
          <button type="button" className="icon-button" title="Duplicate slide" onClick={onDuplicate} disabled={readOnly || index < 0}>
            <Copy size={15} />
          </button>
          <button type="button" className="icon-button danger" title="Delete slide" onClick={onDelete} disabled={readOnly || index < 0}>
            <Trash2 size={15} />
          </button>
          <button type="button" className="button small ghost" onClick={onAdd} disabled={readOnly}>
            <Plus size={14} /> Add slide
          </button>
        </div>
      </div>

      <div className="filmstrip-scroll">
        {slides.map((slide, slideIndex) => {
          const cue = backgroundCues?.[slideIndex] ?? null;
          return (
            <div
              className="filmstrip-item"
              key={slide.id}
              onContextMenu={onSlideContextMenu ? (event) => onSlideContextMenu(event, slide.id) : undefined}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('application/x-anthem-media')) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                const mediaId =
                  event.dataTransfer.getData('application/x-anthem-media') ||
                  event.dataTransfer.getData('text/plain');
                if (mediaId) onDropMedia?.(slide.id, mediaId);
              }}
            >
              <span className="filmstrip-index">{String(slideIndex + 1).padStart(2, '0')}</span>
              <div className="filmstrip-thumb">
                <SlideThumbnail
                  slide={slide}
                  selected={slide.id === selectedId}
                  onClick={() => onSelect(slide.id)}
                  label={slide.label || `Slide ${slideIndex + 1}`}
                  labelColor={slide.sectionId && slide.label ? groupColor(slide.label) : undefined}
                  labelBadge={slide.sectionId && slide.label ? groupShortLabel(slide.label.replace(/\s*\(cont\.\)\s*$/i, '')) : undefined}
                  onLabelContextMenu={slide.sectionId && slide.label ? (event) => sectionColors.openMenu(event, slide.label) : undefined}
                  resolveMedia={resolveMedia}
                  resolveMediaKind={resolveMediaKind}
                />
                {people?.[slide.id]?.length ? (
                  <span className="filmstrip-people">
                    {people[slide.id]!.slice(0, 3).map((person) => (
                      <PersonAvatar key={person.id} id={person.id} name={person.name} size={18} title={`${person.name} is on this slide`} />
                    ))}
                  </span>
                ) : null}
                {cue === 'inherited' ? (
                  <span className="bg-tag inherited" title="Background carried over from an earlier slide">↳ BG</span>
                ) : cue === 'cue' ? (
                  <span className="bg-tag" title="Sets the background for this and following slides">BG</span>
                ) : null}
              </div>
            </div>
          );
        })}
        {!readOnly ? (
          <button type="button" className="filmstrip-add" onClick={onAdd} title="Add a blank slide">
            <Plus size={22} />
            <span>Add slide</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
