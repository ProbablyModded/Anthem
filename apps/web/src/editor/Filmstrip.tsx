import { ChevronLeft, ChevronRight, Copy, Plus, Trash2 } from 'lucide-react';
import type { MediaKind, Slide } from '@anthem/shared';
import { SlideThumbnail } from '@anthem/renderer';

export function Filmstrip({
  slides,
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
}: {
  slides: Slide[];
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
}) {
  const index = slides.findIndex((slide) => slide.id === selectedId);

  return (
    <div className="filmstrip">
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
        {slides.map((slide, slideIndex) => (
          <div
            className="filmstrip-item"
            key={slide.id}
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
            <SlideThumbnail
              slide={slide}
              selected={slide.id === selectedId}
              onClick={() => onSelect(slide.id)}
              label={slide.label || `Slide ${slideIndex + 1}`}
              resolveMedia={resolveMedia}
              resolveMediaKind={resolveMediaKind}
            />
          </div>
        ))}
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
