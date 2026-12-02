/**
 * Three-way merge for live co-editing: when two people change the same service item, each
 * person's changes are kept as long as they touch different things (different slides, different
 * text boxes, different properties of one text box). Only when both changed the very same
 * property does one win, and the merge reports it.
 *
 * base   = the version both started from (the last one this editor saw from the server)
 * mine   = this editor's local version
 * theirs = the newer version on the server
 */
import type { ServiceItem, Slide, SlideElement } from './types.js';

export interface MergeResult<T> {
  value: T;
  /** Human-readable places where both sides changed the same thing (this editor's change won). */
  conflicts: string[];
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One value: whoever changed it wins; both changed → mine (reported). */
function mergeValue<T>(base: T, mine: T, theirs: T, where: string, conflicts: string[]): T {
  if (same(mine, theirs)) return mine;
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  conflicts.push(where);
  return mine;
}

/** A plain object, key by key (keys added or removed on either side are honored). */
export function mergeRecord<T extends Record<string, unknown>>(
  base: T | undefined,
  mine: T,
  theirs: T,
  where = 'item',
  conflicts: string[] = [],
  nested: Record<string, (b: any, m: any, t: any, where: string, conflicts: string[]) => unknown> = {},
): T {
  const result: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(mine), ...Object.keys(theirs)]);
  for (const key of keys) {
    const b = base?.[key];
    const m = mine[key];
    const t = theirs[key];
    const merged =
      nested[key] && m !== undefined && t !== undefined
        ? nested[key](b, m, t, `${where} ${key}`, conflicts)
        : mergeValue(b, m, t, `${where} ${key}`, conflicts);
    if (merged !== undefined) result[key] = merged;
  }
  return result as T;
}

/**
 * A list of things with ids (slides, elements). Order follows theirs, with the entries this editor
 * added placed after the entry they followed. An entry deleted on one side is deleted, unless the
 * other side changed it (then it stays). Entries on both sides merge with `mergeEntry`.
 */
export function mergeList<T extends { id: string }>(
  base: T[] | undefined,
  mine: T[],
  theirs: T[],
  mergeEntry: (base: T | undefined, mine: T, theirs: T) => T,
): T[] {
  const baseById = new Map((base ?? []).map((entry) => [entry.id, entry]));
  const mineById = new Map(mine.map((entry) => [entry.id, entry]));
  const theirsById = new Map(theirs.map((entry) => [entry.id, entry]));
  const result: T[] = [];
  for (const entry of theirs) {
    const mineEntry = mineById.get(entry.id);
    const baseEntry = baseById.get(entry.id);
    if (!mineEntry) {
      // Gone here: deleted by this editor (keep deleted unless they changed it), or added by them.
      if (baseEntry && same(baseEntry, entry)) continue;
      result.push(entry);
      continue;
    }
    result.push(mergeEntry(baseEntry, mineEntry, entry));
  }
  // This editor's additions (not in base, not on the server), after the entry they followed.
  mine.forEach((entry, index) => {
    if (theirsById.has(entry.id)) return;
    const baseEntry = baseById.get(entry.id);
    if (baseEntry) {
      // They deleted it; it stays only if this editor changed it.
      if (same(baseEntry, entry)) return;
    }
    // After the nearest earlier entry (in this editor's order) that is in the result; else first.
    let at = 0;
    for (let previous = index - 1; previous >= 0; previous -= 1) {
      const found = result.findIndex((candidate) => candidate.id === mine[previous]!.id);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    result.splice(at, 0, entry);
  });
  return result;
}

function elementLabel(element: SlideElement): string {
  return element.type === 'text' ? `text “${String((element as { text?: string }).text ?? '').slice(0, 24)}”` : element.type;
}

export function mergeSlide(base: Slide | undefined, mine: Slide, theirs: Slide, conflicts: string[] = []): Slide {
  const where = `slide ${mine.label || ''}`.trim();
  return mergeRecord(base as unknown as Record<string, unknown>, mine as unknown as Record<string, unknown>, theirs as unknown as Record<string, unknown>, where, conflicts, {
    elements: (b: SlideElement[] | undefined, m: SlideElement[], t: SlideElement[]) =>
      mergeList(b, m, t, (be, me, te) =>
        mergeRecord(be as unknown as Record<string, unknown>, me as unknown as Record<string, unknown>, te as unknown as Record<string, unknown>, `${where} ${elementLabel(me)}`, conflicts) as unknown as SlideElement,
      ),
  }) as unknown as Slide;
}

type ItemContent = Pick<ServiceItem, 'title' | 'notes' | 'slides' | 'meta'>;

/** Merges a service item's editable content (title, notes, slides, meta). */
export function mergeServiceItem<T extends ItemContent>(base: ItemContent | undefined, mine: T, theirs: T): MergeResult<T> {
  const conflicts: string[] = [];
  const value = {
    ...theirs,
    title: mergeValue(base?.title, mine.title, theirs.title, 'title', conflicts),
    notes: mergeValue(base?.notes, mine.notes, theirs.notes, 'notes', conflicts),
    meta: mergeRecord(base?.meta ?? {}, mine.meta ?? {}, theirs.meta ?? {}, 'item settings', conflicts),
    slides: mergeList(base?.slides, mine.slides, theirs.slides, (b, m, t) => mergeSlide(b, m, t, conflicts)),
  } as T;
  return { value, conflicts };
}
