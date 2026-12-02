// Unit tests for the presenter main process's decisions (presenter-core.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const core = require('./presenter-core.cjs');

const screenA = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const screenB = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } };
const screenC = { id: 3, bounds: { x: 3840, y: 0, width: 1280, height: 720 } };
const keyFor = (id) => `key-${id}`;
const win = (displayId, over = {}) => ({ displayId: String(displayId), key: keyFor(String(displayId)), healthy: true, bounds: [screenA, screenB, screenC].find((s) => String(s.id) === String(displayId)).bounds, ...over });

describe('output windows', () => {
  it('creates windows for wanted screens that have none', () => {
    const plan = core.planOutputs({ displays: [screenA, screenB, screenC], wantedIds: ['2', '3'], windows: [], keyFor });
    assert.deepEqual(plan, { close: [], move: [], create: [screenB, screenC] });
  });

  it('leaves a healthy, correct window alone when another projector is unplugged', () => {
    const plan = core.planOutputs({ displays: [screenA, screenB], wantedIds: ['2', '3'], windows: [win(2), win(3)], keyFor });
    assert.deepEqual(plan.close, [1], 'only the unplugged screen loses its window');
    assert.deepEqual(plan.move, []);
    assert.deepEqual(plan.create, []);
  });

  it('brings a window back when its screen is plugged in again', () => {
    const plan = core.planOutputs({ displays: [screenA, screenB, screenC], wantedIds: ['2', '3'], windows: [win(2)], keyFor });
    assert.deepEqual(plan, { close: [], move: [], create: [screenC] });
  });

  it('rebuilds crashed windows and windows whose settings changed', () => {
    const plan = core.planOutputs({
      displays: [screenA, screenB, screenC],
      wantedIds: ['2', '3'],
      windows: [win(2, { healthy: false }), win(3, { key: 'old-settings' })],
      keyFor,
    });
    assert.deepEqual(plan.close, [0, 1]);
    assert.deepEqual(plan.create, [screenB, screenC]);
  });

  it('moves a window back over its screen after a resolution or layout change', () => {
    const plan = core.planOutputs({ displays: [screenA, screenB], wantedIds: ['2'], windows: [win(2, { bounds: { x: 0, y: 0, width: 800, height: 600 } })], keyFor });
    assert.deepEqual(plan.move, [{ index: 0, bounds: screenB.bounds }]);
    assert.deepEqual(plan.close, []);
  });

  it('closes duplicate windows and windows for screens no longer wanted', () => {
    const plan = core.planOutputs({ displays: [screenA, screenB], wantedIds: ['2'], windows: [win(2), win(2), win(1)], keyFor });
    assert.deepEqual(plan.close, [1, 2]);
    assert.deepEqual(plan.create, []);
  });
});

describe('operator window placement', () => {
  it('finds the screen holding most of a window', () => {
    assert.equal(core.displayForBounds({ x: 1800, y: 100, width: 600, height: 400 }, [screenA, screenB], screenA), screenB);
    assert.equal(core.displayForBounds({ x: 100, y: 100, width: 300, height: 300 }, [screenA, screenB], screenA), screenA);
  });

  it('moves the operator window off a projector to a free screen, main screen first', () => {
    assert.equal(core.rescueDisplay({ currentId: '2', occupiedIds: new Set(['2']), displays: [screenA, screenB, screenC], primary: screenA }), screenA);
    assert.equal(core.rescueDisplay({ currentId: '1', occupiedIds: new Set(['1', '2']), displays: [screenA, screenB, screenC], primary: screenA }), screenC);
    assert.equal(core.rescueDisplay({ currentId: '1', occupiedIds: new Set(['2']), displays: [screenA, screenB], primary: screenA }), null, 'already fine');
    assert.equal(core.rescueDisplay({ currentId: '1', occupiedIds: new Set(['1']), displays: [screenA], primary: screenA }), null, 'nowhere to go');
  });
});

describe('offline cache', () => {
  const record = {
    files: { m1: 'loop.mp4', m2: 'gone.jpg' },
    fontFiles: { f1: 'Font.woff2' },
    payload: { media: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }], fonts: [{ id: 'f1' }] },
  };

  it('only links files that are really on disk', () => {
    const onDisk = new Set([path.join('/c/media', 'm1', 'loop.mp4'), path.join('/c/fonts', 'f1', 'Font.woff2')]);
    const urls = core.cachedAssetUrls(record, { mediaDir: '/c/media', fontsDir: '/c/fonts', base: 'http://127.0.0.1:5000', exists: (file) => onDisk.has(file) });
    assert.deepEqual(urls.assetUrls, { m1: 'http://127.0.0.1:5000/media/m1/loop.mp4' });
    assert.deepEqual(urls.fontUrls, { f1: 'http://127.0.0.1:5000/fonts/f1/Font.woff2' });
  });

  it('deletes only media and fonts no downloaded service uses', () => {
    const other = { payload: { media: [{ id: 'm9' }], fonts: [] } };
    assert.deepEqual(core.unusedCacheEntries([record, other], ['m1', 'm9', 'old'], ['f1', 'f-old']), { media: ['old'], fonts: ['f-old'] });
  });

  it('deletes nothing while a service file is unreadable', () => {
    assert.deepEqual(core.unusedCacheEntries([record, null], ['old'], ['f-old']), { media: [], fonts: [] });
  });

  it('writes files atomically, leaving no temp file behind', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anthem-core-'));
    try {
      const target = path.join(dir, 'service.json');
      core.writeFileAtomicSync(target, '{"v":1}');
      await core.writeFileAtomic(target, '{"v":2}');
      assert.equal(fs.readFileSync(target, 'utf8'), '{"v":2}');
      assert.deepEqual(fs.readdirSync(dir), ['service.json']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sermon recordings', () => {
  it('lists recordings still waiting for upload, not the one being recorded', () => {
    const entries = ['sermon-a.webm', 'sermon-a.webm.pending', 'sermon-b.webm', 'sermon-c.webm', 'sermon-c.webm.pending', 'notes.txt'];
    assert.deepEqual(core.pendingRecordings(entries), ['sermon-a', 'sermon-c']);
    assert.deepEqual(core.pendingRecordings(entries, new Set(['sermon-c'])), ['sermon-a']);
  });

  it('never lets a recording id reach outside the folder', () => {
    assert.equal(core.recordingFileName('sermon-2026-12-06'), 'sermon-2026-12-06.webm');
    assert.equal(core.recordingFileName('../../secrets'), 'secrets.webm');
    assert.equal(core.recordingFileName('..'), 'recording.webm');
  });
});

describe('OSC', () => {
  it('encodes messages with padded address, type tags and arguments', () => {
    const packet = core.encodeOsc('/anthem/live', [1]);
    assert.equal(packet.length % 4, 0);
    assert.equal(core.oscAddress(packet), '/anthem/live');
    const tags = packet.subarray(16, 20).toString('utf8').replace(/\0+$/, '');
    assert.equal(tags, ',i');
    assert.equal(packet.readInt32BE(20), 1);
    const mixed = core.encodeOsc('/anthem/cue', [2.5, 'Verse 1']);
    assert.equal(mixed.subarray(12, 16).toString('utf8').replace(/\0+$/, ''), ',fs');
    assert.equal(mixed.readFloatBE(16), 2.5);
  });

  it('reads incoming addresses case-insensitively, with or without a terminator', () => {
    assert.equal(core.oscAddress(Buffer.from('/Anthem/Next\0\0\0\0,\0\0\0')), '/anthem/next');
    assert.equal(core.oscAddress(Buffer.from('/anthem/black')), '/anthem/black');
  });
});
