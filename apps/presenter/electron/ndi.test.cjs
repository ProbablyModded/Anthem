// Unit tests for the NDI output helpers (ndi.cjs). The real sender needs the NDI Runtime and is
// checked by hand in OBS or vMix.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const ndi = require('./ndi.cjs');

describe('NDI config', () => {
  it('starts off, named Anthem, 1080p30', () => {
    assert.deepEqual(ndi.normalizeNdiConfig(undefined), {
      enabled: false,
      sourceName: 'Anthem',
      resolution: '1080p',
      frameRate: 30,
      clean: false,
      alpha: false,
    });
  });

  it('keeps valid changes and ignores bad ones', () => {
    const base = ndi.normalizeNdiConfig({ enabled: true, resolution: '720p', frameRate: 60 });
    const next = ndi.normalizeNdiConfig({ resolution: '8k', frameRate: 29.97, enabled: 'yes', alpha: true }, base);
    assert.equal(next.enabled, true);
    assert.equal(next.resolution, '720p');
    assert.equal(next.frameRate, 60);
    assert.equal(next.alpha, true);
  });

  it('cleans the source name and falls back when it is empty', () => {
    assert.equal(ndi.normalizeNdiConfig({ sourceName: '  Main\u0000  Room\n Lyrics ' }).sourceName, 'Main Room Lyrics');
    assert.equal(ndi.normalizeNdiConfig({ sourceName: '   ' }).sourceName, 'Anthem');
    assert.equal(ndi.normalizeNdiConfig({ sourceName: 'x'.repeat(200) }).sourceName.length, 63);
  });

  it('maps resolutions to frame sizes', () => {
    assert.deepEqual(ndi.ndiFrameSize({ resolution: '720p' }), { width: 1280, height: 720 });
    assert.deepEqual(ndi.ndiFrameSize({ resolution: '4k' }), { width: 3840, height: 2160 });
    assert.deepEqual(ndi.ndiFrameSize({ resolution: 'nope' }), { width: 1920, height: 1080 });
  });

  it('asks the output page for clean and key + fill only when chosen', () => {
    assert.deepEqual(ndi.ndiOutputQuery({ clean: false, alpha: false }), { ndi: '1', profile: '{}' });
    assert.deepEqual(ndi.ndiOutputQuery({ clean: true, alpha: true }), { ndi: '1', clean: '1', alpha: '1', profile: '{}' });
  });
});

describe('NDI runtime search', () => {
  it('looks in the NDI 6 then NDI 5 runtime folders on Windows', () => {
    const list = ndi.ndiLibraryCandidates({
      platform: 'win32',
      arch: 'x64',
      env: { NDI_RUNTIME_DIR_V6: 'C:\\Program Files\\NDI\\NDI 6 Runtime\\v6', NDI_RUNTIME_DIR_V5: 'D:\\NDI5', ProgramFiles: 'C:\\Program Files' },
    });
    assert.deepEqual(list, [
      'C:\\Program Files\\NDI\\NDI 6 Runtime\\v6\\Processing.NDI.Lib.x64.dll',
      'D:\\NDI5\\Processing.NDI.Lib.x64.dll',
      'C:\\Program Files\\NDI\\NDI 5 Runtime\\v5\\Processing.NDI.Lib.x64.dll',
      'Processing.NDI.Lib.x64.dll',
    ]);
  });

  it('puts an explicit library path first', () => {
    const list = ndi.ndiLibraryCandidates({ platform: 'linux', arch: 'x64', env: { ANTHEM_NDI_LIBRARY: '/opt/ndi/libndi.so.6' } });
    assert.equal(list[0], '/opt/ndi/libndi.so.6');
    assert.ok(list.includes('libndi.so.6'));
  });

  it('uses the arm64 library on Windows on Arm', () => {
    const list = ndi.ndiLibraryCandidates({ platform: 'win32', arch: 'arm64', env: {} });
    assert.ok(list.every((entry) => entry.endsWith('Processing.NDI.Lib.arm64.dll')));
  });

  it('reports a missing runtime instead of throwing', () => {
    const fakeKoffi = {
      load() {
        throw new Error('cannot open shared object');
      },
    };
    const result = ndi.loadNdiRuntime({
      candidates: ['C:\\nowhere\\Processing.NDI.Lib.x64.dll', 'Processing.NDI.Lib.x64.dll'],
      exists: () => false,
      requireKoffi: () => fakeKoffi,
    });
    assert.equal(result.api, undefined);
    assert.equal(result.missing, true);
    // Absolute paths that do not exist are skipped without trying to load them.
    assert.deepEqual(result.tried, ['Processing.NDI.Lib.x64.dll: cannot open shared object']);
  });

  it('reports a broken FFI module instead of throwing', () => {
    const result = ndi.loadNdiRuntime({
      candidates: ['x'],
      requireKoffi: () => {
        throw new Error('no prebuilt binary');
      },
    });
    assert.match(result.error, /no prebuilt binary/);
  });
});

describe('NDI frames', () => {
  it('uses BGRA for key + fill and BGRX otherwise', () => {
    assert.equal(ndi.fourCcFor(true), 0x41524742);
    assert.equal(ndi.fourCcFor(false), 0x58524742);
  });

  it('turns premultiplied pixels into straight alpha', () => {
    const pixels = Buffer.from([
      10, 20, 30, 255, // opaque: unchanged
      0, 0, 0, 0, // clear: unchanged
      50, 25, 100, 128, // half transparent
      200, 200, 200, 100, // over-bright input is clamped
    ]);
    ndi.unpremultiplyBgra(pixels);
    assert.deepEqual([...pixels], [10, 20, 30, 255, 0, 0, 0, 0, 100, 50, 199, 128, 255, 255, 255, 100]);
  });

  it('drops a frame while the previous one is still encoding, then sends again', () => {
    const calls = [];
    let finish = null;
    const api = {
      sendCreate: (settings) => {
        calls.push(['create', settings.p_ndi_name, settings.clock_video]);
        return { handle: 1 };
      },
      sendDestroy: () => calls.push(['destroy']),
      connections: () => 2,
      sendVideo: {
        async: (_instance, frame, done) => {
          calls.push(['video', frame.xres, frame.yres, frame.FourCC, frame.line_stride_in_bytes, frame.frame_rate_N]);
          finish = done;
        },
      },
    };
    const sender = ndi.createNdiSender(api, { name: 'Anthem', width: 2, height: 1, frameRate: 30, alpha: false });
    const frame = Buffer.alloc(8);
    assert.equal(sender.send(frame), true);
    assert.equal(sender.send(frame), false);
    finish(null);
    assert.equal(sender.send(frame), true);
    // Closing while a frame is in flight waits for it before destroying the source.
    sender.close();
    assert.equal(calls.filter(([kind]) => kind === 'destroy').length, 0);
    finish(null);
    assert.equal(calls.filter(([kind]) => kind === 'destroy').length, 1);
    assert.deepEqual(calls[0], ['create', 'Anthem', false]);
    assert.deepEqual(calls[1], ['video', 2, 1, 0x58524742, 8, 30000]);
    assert.deepEqual(sender.stats(), { frames: 2, dropped: 1 });
    assert.equal(sender.connections(), 0);
  });
});
