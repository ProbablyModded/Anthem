import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DisplayInfo } from './types.js';
import {
  idsFromRoles,
  matchScreen,
  parseScreenSetup,
  resolveScreenSetup,
  rolesFromIds,
  saveScreenSetup,
  setScreenRole,
  validateScreenRoles,
  type ScreenSetupIds,
} from './screenRoles.js';

const laptop: DisplayInfo = { id: 1, label: 'Built-in', width: 1920, height: 1080, x: 0, y: 0, primary: true };
const projector: DisplayInfo = { id: 2, label: 'Epson', width: 1920, height: 1080, x: 1920, y: 0, primary: false };
const stageTv: DisplayInfo = { id: 3, label: 'Samsung', width: 3840, height: 2160, x: 3840, y: 0, primary: false };
const all = [laptop, projector, stageTv];

const setup: ScreenSetupIds = { controlId: 1, outputIds: [2], cleanIds: [], stageId: 3, previewId: null };

test('roles round-trip through ids', () => {
  const roles = rolesFromIds(setup, all);
  assert.deepEqual(roles, { 1: 'control', 2: 'main', 3: 'stage' });
  assert.deepEqual(idsFromRoles(roles, all), setup);
});

test('single roles move instead of duplicating', () => {
  let roles = rolesFromIds(setup, all);
  roles = setScreenRole(roles, 2, 'control');
  assert.equal(roles[1], 'none');
  assert.equal(roles[2], 'control');
  roles = setScreenRole(roles, 1, 'stage');
  assert.equal(roles[3], 'none');
  // Several screens can share the main output (mirrored projectors).
  roles = setScreenRole(roles, 3, 'main');
  roles = setScreenRole(roles, 1, 'main');
  assert.deepEqual(idsFromRoles(roles, all).outputIds, [1, 3]);
});

test('validation needs exactly one control screen and warns about the main display', () => {
  assert.deepEqual(validateScreenRoles(rolesFromIds(setup, all), all), { errors: [], warnings: [] });
  const noControl = validateScreenRoles({ 1: 'main', 2: 'main', 3: 'stage' }, all);
  assert.equal(noControl.errors.length, 1);
  const swapped = validateScreenRoles({ 1: 'main', 2: 'control', 3: 'none' }, all);
  assert.equal(swapped.errors.length, 0);
  assert.match(swapped.warnings.join(' '), /main display/);
  const noMain = validateScreenRoles({ 1: 'control', 2: 'stage', 3: 'none' }, all);
  assert.match(noMain.warnings.join(' '), /No screen shows the main output/);
});

test('ids of unplugged screens are kept', () => {
  const roles = rolesFromIds(setup, [laptop, stageTv]);
  const ids = idsFromRoles(roles, [laptop, stageTv], setup);
  assert.deepEqual(ids.outputIds, [2]);
});

test('matching falls back to name and size, then size and position', () => {
  const renumbered = { ...projector, id: 22 };
  assert.equal(matchScreen({ ...projector, label: 'Epson' }, [laptop, renumbered])?.id, 22);
  const renamed = { ...projector, id: 23, label: 'Generic PnP Monitor' };
  assert.equal(matchScreen(projector, [laptop, renamed])?.id, 23);
  const moved = { ...projector, id: 24, label: 'Other', x: -1920 };
  assert.equal(matchScreen(projector, [laptop, moved]), null);
});

test('a restored setup never puts the audience output on the control screen', () => {
  const saved = saveScreenSetup(setup, all, null);
  assert.deepEqual(resolveScreenSetup(saved, all), setup);

  // The projector is unplugged and Windows renumbers the laptop panel so that it now matches the
  // projector's size and position. The projector's role must stay missing, not move to the laptop.
  const laptopOnly: DisplayInfo[] = [{ ...laptop, id: 9, x: 1920 }];
  const resolved = resolveScreenSetup(saved, laptopOnly);
  assert.equal(resolved.controlId, 9);
  assert.ok(!resolved.outputIds.includes(9));
  assert.deepEqual(resolved.outputIds, [2]);

  // The projector comes back with a new id: it gets its role back.
  const back = resolveScreenSetup(saved, [laptop, { ...projector, id: 42 }, stageTv]);
  assert.deepEqual(back.outputIds, [42]);
  assert.equal(back.stageId, 3);
});

test('a missing control screen falls back to the main display', () => {
  const saved = saveScreenSetup({ ...setup, controlId: 3, stageId: null }, all, null);
  const resolved = resolveScreenSetup(saved, [laptop, projector]);
  assert.equal(resolved.controlId, 1);
  assert.deepEqual(resolved.outputIds, [2]);
});

test('a missing control screen never takes a screen the audience needs', () => {
  const saved = saveScreenSetup(setup, all, null);
  // The laptop is gone and the projector is now Windows' main display.
  const projectorPrimary = { ...projector, primary: true };
  const spare: DisplayInfo = { id: 5, label: 'Spare', width: 1920, height: 1080, x: 0, y: 1080, primary: false, control: true };
  const resolved = resolveScreenSetup(saved, [projectorPrimary, stageTv, spare]);
  assert.deepEqual(resolved.outputIds, [2]);
  assert.equal(resolved.stageId, 3);
  assert.equal(resolved.controlId, 5);
  // The projector now sits where the laptop was (same size and position): it is still the projector.
  const moved = resolveScreenSetup(saved, [{ ...projector, x: 0 }, stageTv, spare]);
  assert.deepEqual(moved.outputIds, [2]);
  assert.equal(moved.controlId, 5);
  // With no free screen the saved id is kept (and nothing is moved).
  const none = resolveScreenSetup(saved, [projectorPrimary, stageTv]);
  assert.equal(none.controlId, 1);
  assert.deepEqual(none.outputIds, [2]);
});

test('saving keeps descriptions of unplugged screens and parsing rejects junk', () => {
  const first = saveScreenSetup(setup, all, null);
  const second = saveScreenSetup(setup, [laptop, stageTv], first);
  assert.equal(second.main[0].label, 'Epson');
  assert.deepEqual(parseScreenSetup(JSON.parse(JSON.stringify(second))), second);
  assert.equal(parseScreenSetup('nope'), null);
  assert.deepEqual(parseScreenSetup({ main: [{ id: 'x' }] })?.main, []);
});
