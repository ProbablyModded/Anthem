import { useRef, useState } from 'react';
import type * as React from 'react';
import { Copy, Plus, X } from 'lucide-react';
import type { SongArrangement, SongGroup } from '@anthem/shared';
import { groupColor, groupShortLabel } from '@anthem/shared';

/**
 * Fast arrangement changes in the booth: switch between saved arrangements, or
 * re-order the song's groups on the fly (click a group to add it, drag chips
 * to reorder, repeat or remove). Changes apply to the output immediately.
 */
export function ArrangementPanel({
  title,
  groups,
  arrangements,
  activeId,
  order,
  onApply,
  onSaveToService,
  saving,
  canSave,
}: {
  title: string;
  groups: SongGroup[];
  arrangements: SongArrangement[];
  activeId: string;
  order: string[];
  onApply: (order: string[], arrangementId: string, arrangements: SongArrangement[]) => void;
  onSaveToService?: () => void;
  saving?: boolean;
  canSave?: boolean;
}) {
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [moving, setMoving] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);

  /** Pointer-based reordering (reliable with mouse and touch in the desktop app). */
  const startMove = (event: React.PointerEvent, index: number) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    let target = index;
    const onMove = (move: PointerEvent) => {
      if (!active && Math.hypot(move.clientX - startX, move.clientY - startY) < 5) return;
      active = true;
      setMoving(index);
      const chips = [...(stripRef.current?.querySelectorAll<HTMLElement>('.arr-chip.placed') ?? [])];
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
      setOrder(next);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  const labels = new Map(groups.map((group) => [group.id, group.label]));

  const setOrder = (next: string[]) =>
    onApply(next, activeId, arrangements.map((entry) => (entry.id === activeId ? { ...entry, order: next } : entry)));

  const drop = (event: React.DragEvent, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    setDropIndex(null);
    const groupId = event.dataTransfer.getData('application/x-anthem-group');
    const from = event.dataTransfer.getData('application/x-anthem-order-index');
    const next = order.slice();
    if (groupId) next.splice(index, 0, groupId);
    else if (from !== '') {
      const source = Number(from);
      const [moved] = next.splice(source, 1);
      if (moved === undefined) return;
      next.splice(source < index ? index - 1 : index, 0, moved);
    } else return;
    setOrder(next);
  };

  return (
    <div className="arr-panel">
      <div className="arr-label">Arrangement</div>
      <div className="arr-head">
        <strong>{title}</strong>
        <select
          className="p-input"
          value={activeId}
          onChange={(event) => {
            const target = arrangements.find((entry) => entry.id === event.target.value);
            if (target) onApply(target.order, target.id, arrangements);
          }}
          aria-label="Arrangement"
        >
          {arrangements.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        <button
          type="button"
          className="p-button ghost small"
          onClick={() => {
            const name = window.prompt('Save this order as a new arrangement', 'Practice');
            if (!name?.trim()) return;
            const id = `arr-${Date.now().toString(36)}`;
            onApply(order, id, [...arrangements, { id, name: name.trim(), order }]);
          }}
          title="Keep this order as a named arrangement"
        >
          <Plus size={13} /> Save as…
        </button>
      </div>

      <div className="arr-label">Song components · click or drag to add</div>
      <div className="arr-chips">
        {groups.map((group) => (
          <span
            key={group.id}
            className="arr-chip"
            style={{ ['--group-color' as string]: groupColor(group.label) }}
            draggable
            role="button"
            tabIndex={0}
            onDragStart={(event) => event.dataTransfer.setData('application/x-anthem-group', group.id)}
            onClick={() => setOrder([...order, group.id])}
            onKeyDown={(event) => {
              if (event.key === 'Enter') setOrder([...order, group.id]);
            }}
          >
            <b>{groupShortLabel(group.label)}</b> {group.label}
          </span>
        ))}
      </div>

      <div className="arr-label">Arrangement · drag to rearrange</div>
      <div
        ref={stripRef}
        className="arr-strip"
        onDragOver={(event) => {
          event.preventDefault();
          if (event.target === event.currentTarget) setDropIndex(order.length);
        }}
        onDrop={(event) => drop(event, order.length)}
      >
        {order.length === 0 ? <span className="arr-empty">Add groups to build the order.</span> : null}
        {order.map((groupId, index) => {
          const label = labels.get(groupId) ?? '?';
          return (
            <span
              key={`${groupId}-${index}`}
              className={`arr-chip placed ${dropIndex === index ? 'drop-before' : ''} ${moving === index ? 'moving' : ''}`}
              style={{ ['--group-color' as string]: groupColor(label) }}
              onPointerDown={(event) => startMove(event, index)}
              onDragOver={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const bounds = event.currentTarget.getBoundingClientRect();
                setDropIndex(event.clientX < bounds.left + bounds.width / 2 ? index : index + 1);
              }}
              onDrop={(event) => drop(event, dropIndex ?? index)}
              title={label}
            >
              <b>{groupShortLabel(label)}</b> {label}
              <span className="arr-chip-actions">
                <button
                  type="button"
                  title="Repeat"
                  onClick={() => {
                    const next = order.slice();
                    next.splice(index + 1, 0, groupId);
                    setOrder(next);
                  }}
                >
                  <Copy size={11} />
                </button>
                <button type="button" title="Remove from this arrangement" onClick={() => setOrder(order.filter((_value, itemIndex) => itemIndex !== index))}>
                  <X size={11} />
                </button>
              </span>
            </span>
          );
        })}
      </div>

      {onSaveToService ? (
        <div className="arr-foot">
          <span className="setup-hint">Changes play right away and are remembered on this computer.</span>
          <button type="button" className="p-button primary small" onClick={onSaveToService} disabled={!canSave || saving}>
            {saving ? 'Saving…' : canSave ? 'Save to the service' : 'Sign in to save to the service'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
