import { useRef, useState } from 'react';
import type * as React from 'react';
import { Copy, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { SongArrangement, SongGroup } from '@anthem/shared';
import { groupColor, groupShortLabel } from '@anthem/shared';
import { useSectionColors } from '../sectionColors';

/**
 * ProPresenter-style arrangement editing: a Groups row of the song's labeled
 * sections, and an Arrangement strip built from those chips (repeats allowed).
 * Click or drag a group to add it, drag chips to reorder, and keep several
 * named arrangements per song.
 */
export function ArrangementEditor({
  groups,
  arrangements,
  activeId,
  order,
  readOnly = false,
  compact = false,
  onOrder,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
  actions,
}: {
  groups: SongGroup[];
  arrangements: SongArrangement[];
  activeId: string;
  order: string[];
  readOnly?: boolean;
  compact?: boolean;
  onOrder: (order: string[]) => void;
  onSwitch: (id: string) => void;
  onCreate?: (name: string, order: string[]) => void;
  onRename?: (id: string, name: string) => void;
  onDelete?: (id: string) => void;
  /** Extra controls shown after the order strip (compact: on the same line). */
  actions?: React.ReactNode;
}) {
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [moving, setMoving] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);

  /** Pointer-based reordering inside the strip (works the same with mouse, touch, and in the desktop app). */
  const startMove = (event: React.PointerEvent, index: number) => {
    if (readOnly || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    let target = index;
    const onMove = (move: PointerEvent) => {
      if (!active && Math.hypot(move.clientX - startX, move.clientY - startY) < 5) return;
      active = true;
      setMoving(index);
      const chips = [...(stripRef.current?.querySelectorAll<HTMLElement>('.group-chip.placed') ?? [])];
      let best = { distance: Infinity, at: order.length };
      chips.forEach((chipElement, chipIndex) => {
        const rect = chipElement.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const distance = Math.hypot(move.clientX - centerX, (move.clientY - centerY) * 2);
        if (distance < best.distance) best = { distance, at: move.clientX < centerX ? chipIndex : chipIndex + 1 };
      });
      target = best.at;
      setDropIndex(target);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setMoving(null);
      setDropIndex(null);
      if (!active || target === index || target === index + 1) return;
      const next = order.slice();
      const [moved] = next.splice(index, 1);
      next.splice(index < target ? target - 1 : target, 0, moved!);
      onOrder(next);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  const labels = new Map(groups.map((group) => [group.id, group.label]));
  const active = arrangements.find((entry) => entry.id === activeId) ?? arrangements[0];

  const drop = (event: React.DragEvent, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    setDropIndex(null);
    if (readOnly) return;
    const groupId = event.dataTransfer.getData('application/x-anthem-group');
    const from = event.dataTransfer.getData('application/x-anthem-order-index');
    const next = order.slice();
    if (groupId) {
      next.splice(index, 0, groupId);
    } else if (from !== '') {
      const source = Number(from);
      const [moved] = next.splice(source, 1);
      if (moved === undefined) return;
      next.splice(source < index ? index - 1 : index, 0, moved);
    } else {
      return;
    }
    onOrder(next);
  };

  const sectionColors = useSectionColors();
  const chip = (key: string, groupId: string, children: React.ReactNode, extra: React.HTMLAttributes<HTMLSpanElement> = {}) => {
    const label = labels.get(groupId) ?? 'Missing';
    return (
      <span
        key={key}
        {...extra}
        className={`group-chip ${extra.className ?? ''}`}
        style={{ ['--group-color' as string]: groupColor(label) }}
        title={`${label} (right-click to change the color)`}
        onContextMenu={(event) => sectionColors.openMenu(event, label)}
      >
        {children}
      </span>
    );
  };

  const picker = (
        <div className="arrangement-picker">
          <select value={active?.id ?? ''} onChange={(event) => onSwitch(event.target.value)} aria-label="Arrangement">
            {arrangements.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          {onCreate && !readOnly ? (
            <>
              <button
                type="button"
                className="tiny-button"
                title="New arrangement (starts from the song's natural order)"
                onClick={() => {
                  const name = window.prompt('Name the new arrangement', `Arrangement ${arrangements.length + 1}`);
                  if (name?.trim()) onCreate(name.trim(), groups.map((group) => group.id));
                }}
              >
                <Plus size={13} />
              </button>
              <button
                type="button"
                className="tiny-button"
                title="Duplicate this arrangement"
                onClick={() => {
                  const name = window.prompt('Name the copy', `${active?.name ?? 'Arrangement'} copy`);
                  if (name?.trim()) onCreate(name.trim(), order);
                }}
              >
                <Copy size={13} />
              </button>
            </>
          ) : null}
          {onRename && active && !readOnly ? (
            <button
              type="button"
              className="tiny-button"
              title="Rename"
              onClick={() => {
                const name = window.prompt('Rename arrangement', active.name);
                if (name?.trim()) onRename(active.id, name.trim());
              }}
            >
              <Pencil size={13} />
            </button>
          ) : null}
          {onDelete && active && arrangements.length > 1 && !readOnly ? (
            <button
              type="button"
              className="tiny-button danger"
              title="Delete this arrangement"
              onClick={() => {
                if (window.confirm(`Delete the arrangement “${active.name}”?`)) onDelete(active.id);
              }}
            >
              <Trash2 size={13} />
            </button>
          ) : null}
        </div>
  );

  const sourceChips = (
        <div className="group-chips" aria-label="Song components">
          {groups.map((group) =>
            chip(
              group.id,
              group.id,
              <>
                <b>{groupShortLabel(group.label)}</b>
                <span>{group.label || 'Untitled'}</span>
              </>,
              {
                draggable: !readOnly,
                role: 'button',
                tabIndex: 0,
                onDragStart: (event) => {
                  event.dataTransfer.setData('application/x-anthem-group', group.id);
                  event.dataTransfer.effectAllowed = 'copy';
                },
                onClick: () => !readOnly && onOrder([...order, group.id]),
                onKeyDown: (event) => {
                  if ((event.key === 'Enter' || event.key === ' ') && !readOnly) {
                    event.preventDefault();
                    onOrder([...order, group.id]);
                  }
                },
                className: 'source',
              },
            ),
          )}
        </div>
  );

  const stripHint = 'Drag to reorder · click a song component to add it · ✕ only removes it from this arrangement';
  const strip = (
      <div
        ref={stripRef}
        title={compact ? stripHint : undefined}
        aria-label="Arrangement order"
        className={`arrangement-strip ${dropIndex === order.length ? 'drop-end' : ''} ${moving !== null ? 'reordering' : ''}`}
        onDragOver={(event) => {
          if (readOnly) return;
          event.preventDefault();
          if (event.target === event.currentTarget) setDropIndex(order.length);
        }}
        onDragLeave={(event) => {
          if (event.target === event.currentTarget) setDropIndex(null);
        }}
        onDrop={(event) => drop(event, order.length)}
      >
        {order.length === 0 ? <span className="arrangement-strip-empty">Click or drag groups here to build the order.</span> : null}
        {order.map((groupId, index) =>
          chip(
            `${groupId}-${index}`,
            groupId,
            <>
              <b>{groupShortLabel(labels.get(groupId) ?? '?')}</b>
              <span>{labels.get(groupId) ?? 'Missing'}</span>
              {!readOnly ? (
                <span className="group-chip-actions">
                  <button
                    type="button"
                    title="Repeat"
                    onClick={(event) => {
                      event.stopPropagation();
                      const next = order.slice();
                      next.splice(index + 1, 0, groupId);
                      onOrder(next);
                    }}
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    type="button"
                    title="Remove from this arrangement (the section itself stays in the song)"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOrder(order.filter((_value, itemIndex) => itemIndex !== index));
                    }}
                  >
                    <X size={11} />
                  </button>
                </span>
              ) : null}
            </>,
            {
              className: `placed ${dropIndex === index ? 'drop-before' : ''} ${moving === index ? 'moving' : ''}`,
              onPointerDown: (event) => startMove(event, index),
              // Groups dragged in from the Groups row can land between chips.
              onDragOver: (event) => {
                if (readOnly) return;
                event.preventDefault();
                event.stopPropagation();
                const bounds = event.currentTarget.getBoundingClientRect();
                setDropIndex(event.clientX < bounds.left + bounds.width / 2 ? index : index + 1);
              },
              onDrop: (event) => drop(event, dropIndex ?? index),
            },
          ),
        )}
      </div>
  );

  if (compact) {
    // Two lines: arrangement picker + song components; then the order strip + actions (e.g. Save).
    return (
      <div className="arrangement-editor compact">
        <div className="arrangement-line">
          {picker}
          {sourceChips}
        </div>
        <div className="arrangement-line">
          {strip}
          {actions ? <div className="arrangement-line-actions">{actions}</div> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="arrangement-editor">
      <div className="arrangement-editor-row">
        <span className="arrangement-editor-label">Arrangement</span>
        {picker}
      </div>

      <div className="arrangement-editor-row">
        <span className="arrangement-editor-label">Song components</span>
        {sourceChips}
      </div>

      <div className="arrangement-editor-row strip-heading">
        <span className="arrangement-editor-label">Arrangement</span>
        <span className="arrangement-editor-hint">{stripHint.replace('click a song component', 'click a song component above')}</span>
      </div>
      {strip}
      {actions}
    </div>
  );
}
