import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * A user-resizable column width, saved in localStorage. `null` means "use the layout's default"
 * (the CSS fallback), so responsive defaults keep working until someone drags.
 */
export function useColumnWidth(key: string, min: number, max: number) {
  const [width, setWidthState] = useState<number | null>(() => {
    try {
      const value = Number(localStorage.getItem(key));
      return Number.isFinite(value) && value >= min && value <= max ? value : null;
    } catch {
      return null; // Storage unavailable: use the default width.
    }
  });
  const setWidth = useCallback(
    (value: number | null) => {
      const next = value === null ? null : Math.round(Math.max(min, Math.min(max, value)));
      setWidthState(next);
      try {
        if (next === null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(next));
      } catch {
        // Not saved; the width still applies for this session.
      }
    },
    [key, min, max],
  );
  return [width, setWidth] as const;
}

/**
 * Drag handle on a column edge. `side` is which edge of the column it sits on: dragging a
 * right-edge handle right widens the column; dragging a left-edge handle left widens it.
 */
export function ColumnResizeHandle({
  side,
  label,
  width,
  min,
  max,
  onResize,
  onReset,
}: {
  side: 'left' | 'right';
  label: string;
  /** Current rendered width of the column in px. */
  width: () => number;
  min: number;
  max: number;
  onResize: (width: number) => void;
  onReset: () => void;
}) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  function start(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: width() };
    document.body.classList.add('column-resizing');
  }

  function move(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const delta = event.clientX - drag.current.startX;
    onResize(drag.current.startWidth + (side === 'right' ? delta : -delta));
  }

  function end(event: ReactPointerEvent<HTMLDivElement>) {
    drag.current = null;
    document.body.classList.remove('column-resizing');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return (
    <div
      className={`column-resize-handle ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width())}
      tabIndex={0}
      title={`${label}. Drag to resize; double-click to reset.`}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 40 : 10;
        const grow = side === 'right' ? 'ArrowRight' : 'ArrowLeft';
        const shrink = side === 'right' ? 'ArrowLeft' : 'ArrowRight';
        if (event.key === grow) onResize(width() + step);
        else if (event.key === shrink) onResize(width() - step);
        else return;
        event.preventDefault();
      }}
    />
  );
}
