import type { DisplayInfo } from './types.js';

/** What a connected screen is used for in the presenter. */
export type ScreenRole = 'control' | 'main' | 'clean' | 'stage' | 'preview' | 'none';

export const SCREEN_ROLE_OPTIONS: Array<{ value: ScreenRole; label: string; hint: string }> = [
  { value: 'control', label: 'Control', hint: 'The Anthem operator window.' },
  { value: 'main', label: 'Main output', hint: 'What the audience sees. Pick several for mirrored projectors.' },
  { value: 'clean', label: 'Clean feed', hint: 'Audience output without lower thirds, ticker or logo (for a stream or recording).' },
  { value: 'stage', label: 'Confidence monitor', hint: 'Current and next lyrics, clock and notes for the team on stage.' },
  { value: 'preview', label: 'Operator preview', hint: 'The audience output for the booth; never counts as an output.' },
  { value: 'none', label: 'Not used', hint: 'Anthem leaves this screen alone.' },
];

/** Roles that only one screen can have at a time. */
const SINGLE_ROLES: ScreenRole[] = ['control', 'stage', 'preview'];

/** Enough about a screen to find it again when Windows renumbers it. */
export interface ScreenDescriptor {
  id: number;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
}

/** The display ids each role uses (the shape the presenter keeps in its state). */
export interface ScreenSetupIds {
  controlId: number | null;
  /** Every audience output, clean feeds included. */
  outputIds: number[];
  /** The outputs (a subset of outputIds) that are clean feeds. */
  cleanIds: number[];
  stageId: number | null;
  previewId: number | null;
}

/** What is remembered across restarts. */
export interface SavedScreenSetup {
  version: 1;
  control: ScreenDescriptor | null;
  main: ScreenDescriptor[];
  clean: ScreenDescriptor[];
  stage: ScreenDescriptor | null;
  preview: ScreenDescriptor | null;
}

export type ScreenRoles = Record<number, ScreenRole>;

export function describeDisplay(display: DisplayInfo): ScreenDescriptor {
  return { id: display.id, label: display.label, width: display.width, height: display.height, x: display.x, y: display.y };
}

/** One role per connected display, read from the presenter's ids. */
export function rolesFromIds(ids: ScreenSetupIds, displays: DisplayInfo[]): ScreenRoles {
  const roles: ScreenRoles = {};
  for (const display of displays) {
    const id = display.id;
    if (id === ids.controlId) roles[id] = 'control';
    else if (ids.outputIds.includes(id)) roles[id] = ids.cleanIds.includes(id) ? 'clean' : 'main';
    else if (id === ids.stageId) roles[id] = 'stage';
    else if (id === ids.previewId) roles[id] = 'preview';
    else roles[id] = 'none';
  }
  return roles;
}

/**
 * Give one display a new role. Control, the confidence monitor and the operator preview belong to one
 * screen only, so the screen that had it before becomes "Not used".
 */
export function setScreenRole(roles: ScreenRoles, displayId: number, role: ScreenRole): ScreenRoles {
  const next: ScreenRoles = { ...roles };
  if (SINGLE_ROLES.includes(role)) {
    for (const key of Object.keys(next)) {
      const id = Number(key);
      if (id !== displayId && next[id] === role) next[id] = 'none';
    }
  }
  next[displayId] = role;
  return next;
}

/**
 * Turn per-display roles back into ids. Roles of displays that are not connected right now are kept
 * from `previous`, so unplugging a projector doesn't forget it.
 */
export function idsFromRoles(roles: ScreenRoles, displays: DisplayInfo[], previous?: ScreenSetupIds): ScreenSetupIds {
  const connected = new Set(displays.map((display) => display.id));
  const keep = (id: number | null | undefined) => (id !== null && id !== undefined && !connected.has(id) ? id : null);
  const ids: ScreenSetupIds = { controlId: null, outputIds: [], cleanIds: [], stageId: null, previewId: null };
  for (const display of displays) {
    const role = roles[display.id] ?? 'none';
    if (role === 'control') ids.controlId = display.id;
    else if (role === 'main') ids.outputIds.push(display.id);
    else if (role === 'clean') {
      ids.outputIds.push(display.id);
      ids.cleanIds.push(display.id);
    } else if (role === 'stage') ids.stageId = display.id;
    else if (role === 'preview') ids.previewId = display.id;
  }
  if (previous) {
    const taken = new Set([ids.controlId, ...ids.outputIds, ids.stageId, ids.previewId].filter((id) => id !== null));
    for (const id of previous.outputIds) {
      if (!connected.has(id) && !taken.has(id)) {
        ids.outputIds.push(id);
        if (previous.cleanIds.includes(id)) ids.cleanIds.push(id);
      }
    }
    if (ids.controlId === null) ids.controlId = keep(previous.controlId);
    if (ids.stageId === null) ids.stageId = keep(previous.stageId);
    if (ids.previewId === null) ids.previewId = keep(previous.previewId);
  }
  return ids;
}

export interface ScreenValidation {
  errors: string[];
  warnings: string[];
}

export function validateScreenRoles(roles: ScreenRoles, displays: DisplayInfo[]): ScreenValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const list = displays.map((display) => ({ display, role: roles[display.id] ?? 'none' }));
  const controls = list.filter((entry) => entry.role === 'control');
  const audience = list.filter((entry) => entry.role === 'main' || entry.role === 'clean');
  if (controls.length === 0) errors.push('Choose one screen for the Control window.');
  if (controls.length > 1) errors.push('Only one screen can be the Control screen.');
  for (const role of ['stage', 'preview'] as const) {
    if (list.filter((entry) => entry.role === role).length > 1) {
      errors.push(`Only one screen can be the ${role === 'stage' ? 'confidence monitor' : 'operator preview'}.`);
    }
  }
  if (displays.length > 1 && !list.some((entry) => entry.role === 'main')) {
    warnings.push('No screen shows the main output.');
  }
  if (displays.length === 1) {
    warnings.push('Only one screen is connected, so the audience output has nowhere to go. Connect a projector or TV.');
  }
  const control = controls.length === 1 ? controls[0].display : null;
  if (control && !control.primary && audience.some((entry) => entry.display.primary)) {
    warnings.push(
      "The audience output is on Windows' main display (the one with the taskbar). Notifications and pop-ups can appear on it; consider making it the Control screen.",
    );
  }
  return { errors, warnings };
}

/** Find the display a saved descriptor refers to: same id, then same name and size, then same size and position. */
export function matchScreen(
  saved: ScreenDescriptor,
  displays: DisplayInfo[],
  exclude: ReadonlySet<number> = new Set(),
  /** 'strong': id or name + size only. 'weak': size + position only. */
  tier: 'all' | 'strong' | 'weak' = 'all',
): DisplayInfo | null {
  const free = displays.filter((display) => !exclude.has(display.id));
  const sameSize = (display: DisplayInfo) => display.width === saved.width && display.height === saved.height;
  const strong = () =>
    free.find((display) => display.id === saved.id) ??
    (saved.label ? free.find((display) => display.label === saved.label && sameSize(display)) : undefined);
  const weak = () => free.find((display) => sameSize(display) && display.x === saved.x && display.y === saved.y);
  if (tier === 'strong') return strong() ?? null;
  if (tier === 'weak') return weak() ?? null;
  return strong() ?? weak() ?? null;
}

/**
 * Resolve a saved setup against the displays connected now. Every role is first matched by id or by
 * name + size; only screens still unmatched after that fall back to size + position. So a renamed or
 * renumbered screen is found again, but a weak guess can never take a screen that another role clearly
 * owns: the audience output can't land on the operator's screen (or the reverse) after a display is
 * unplugged or renumbered. A role whose screen is missing keeps its old id (nothing opens there) until
 * that screen comes back.
 */
export function resolveScreenSetup(
  saved: SavedScreenSetup,
  displays: DisplayInfo[],
  /** Filled with old id → new id for screens that were found under a new id. */
  renumbered?: Map<number, number>,
): ScreenSetupIds {
  type Kind = 'control' | 'main' | 'clean' | 'stage' | 'preview';
  const entries: Array<{ kind: Kind; descriptor: ScreenDescriptor; id: number | null }> = [];
  if (saved.control) entries.push({ kind: 'control', descriptor: saved.control, id: null });
  for (const descriptor of saved.main) entries.push({ kind: 'main', descriptor, id: null });
  for (const descriptor of saved.clean) entries.push({ kind: 'clean', descriptor, id: null });
  if (saved.stage) entries.push({ kind: 'stage', descriptor: saved.stage, id: null });
  if (saved.preview) entries.push({ kind: 'preview', descriptor: saved.preview, id: null });

  const taken = new Set<number>();
  for (const tier of ['strong', 'weak'] as const) {
    for (const entry of entries) {
      if (entry.id !== null) continue;
      const match = matchScreen(entry.descriptor, displays, taken, tier);
      if (!match) continue;
      taken.add(match.id);
      entry.id = match.id;
      if (match.id !== entry.descriptor.id) renumbered?.set(entry.descriptor.id, match.id);
    }
  }
  // Missing: keep the old id unless a connected screen now has it (it belongs to something else).
  for (const entry of entries) {
    if (entry.id === null && !displays.some((display) => display.id === entry.descriptor.id)) entry.id = entry.descriptor.id;
  }

  const first = (kind: Kind) => entries.find((entry) => entry.kind === kind && entry.id !== null)?.id ?? null;
  let controlId = first('control');
  const outputIds: number[] = [];
  const cleanIds: number[] = [];
  for (const entry of entries) {
    if ((entry.kind !== 'main' && entry.kind !== 'clean') || entry.id === null || outputIds.includes(entry.id)) continue;
    outputIds.push(entry.id);
    if (entry.kind === 'clean') cleanIds.push(entry.id);
  }
  const stageId = first('stage');
  const previewId = first('preview');
  if (controlId === null || !displays.some((display) => display.id === controlId)) {
    // The Control screen is missing: use a screen no other role needs, preferring the one the control
    // window is on now, then Windows' main display. Nothing is taken away from the audience for it.
    const free = displays.filter((display) => !taken.has(display.id));
    const fallback = free.find((display) => display.control) ?? free.find((display) => display.primary) ?? free[0] ?? null;
    controlId = fallback ? fallback.id : controlId;
  }
  return { controlId, outputIds, cleanIds, stageId, previewId };
}

/**
 * Remember the setup. Connected displays are described as they are now; a role whose display is not
 * connected keeps the description it had, so it is restored when that display returns.
 */
export function saveScreenSetup(ids: ScreenSetupIds, displays: DisplayInfo[], previous: SavedScreenSetup | null): SavedScreenSetup {
  const known = new Map<number, ScreenDescriptor>();
  if (previous) {
    for (const descriptor of [previous.control, ...previous.main, ...previous.clean, previous.stage, previous.preview]) {
      if (descriptor) known.set(descriptor.id, descriptor);
    }
  }
  for (const display of displays) known.set(display.id, describeDisplay(display));
  const describe = (id: number | null) => (id === null ? null : known.get(id) ?? null);
  const list = (values: number[]) => values.map(describe).filter((value): value is ScreenDescriptor => value !== null);
  return {
    version: 1,
    control: describe(ids.controlId),
    main: list(ids.outputIds.filter((id) => !ids.cleanIds.includes(id))),
    clean: list(ids.cleanIds.filter((id) => ids.outputIds.includes(id))),
    stage: describe(ids.stageId),
    preview: describe(ids.previewId),
  };
}

export function parseScreenSetup(value: unknown): SavedScreenSetup | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const descriptor = (item: unknown): ScreenDescriptor | null => {
    if (!item || typeof item !== 'object') return null;
    const entry = item as Record<string, unknown>;
    const numbers = ['id', 'width', 'height', 'x', 'y'].map((key) => Number(entry[key]));
    if (numbers.some((number) => !Number.isFinite(number))) return null;
    const [id, width, height, x, y] = numbers;
    return { id, width, height, x, y, label: typeof entry.label === 'string' ? entry.label : '' };
  };
  const list = (items: unknown) =>
    Array.isArray(items) ? items.map(descriptor).filter((item): item is ScreenDescriptor => item !== null) : [];
  return {
    version: 1,
    control: descriptor(raw.control),
    main: list(raw.main),
    clean: list(raw.clean),
    stage: descriptor(raw.stage),
    preview: descriptor(raw.preview),
  };
}

/** True when two id sets would open the same windows in the same places. */
export function sameScreenSetup(a: ScreenSetupIds, b: ScreenSetupIds): boolean {
  const list = (values: number[]) => [...values].sort((x, y) => x - y).join(',');
  return (
    a.controlId === b.controlId &&
    a.stageId === b.stageId &&
    a.previewId === b.previewId &&
    list(a.outputIds) === list(b.outputIds) &&
    list(a.cleanIds) === list(b.cleanIds)
  );
}
