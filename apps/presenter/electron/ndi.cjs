// NDI® output for the presenter.
//
// Anthem does not ship any part of the NDI SDK. It loads the NDI Runtime that the user installed
// (free, from https://ndi.video) at run time through an FFI layer, and turns NDI off with a clear
// message when the runtime is missing. NDI® is a registered trademark of Vizrt NDI AB.
//
// The pure helpers (config, library search, pixel conversion) are exported for unit tests. The
// sender itself needs the real runtime and is exercised by hand in OBS or vMix.
const path = require('node:path');
const fs = require('node:fs');

const NDI_RUNTIME_URL = 'https://ndi.link/NDIRedistV6';
const NDI_HOME_URL = 'https://ndi.video';

const RESOLUTIONS = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '4k': { width: 3840, height: 2160 },
};
const FRAME_RATES = [25, 30, 50, 60];

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  sourceName: 'Anthem',
  resolution: '1080p',
  frameRate: 30,
  // Clean feed: no logo bug, ticker or lower third (the same as a projector marked "clean").
  clean: false,
  // Key + fill: slide backgrounds are left out and the frame carries an alpha channel, so a
  // switcher can put the words over a camera.
  alpha: false,
});

/** Turns whatever was saved or sent from the UI into a valid NDI config. */
function normalizeNdiConfig(input, base = DEFAULT_CONFIG) {
  const source = input && typeof input === 'object' ? input : {};
  const next = { ...DEFAULT_CONFIG, ...base };
  if (typeof source.enabled === 'boolean') next.enabled = source.enabled;
  if (typeof source.sourceName === 'string') {
    // NDI names show up as "MACHINE (name)". Keep them short and printable.
    const cleaned = source.sourceName.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 63);
    next.sourceName = cleaned || DEFAULT_CONFIG.sourceName;
  }
  if (typeof source.resolution === 'string' && RESOLUTIONS[source.resolution]) next.resolution = source.resolution;
  const rate = Number(source.frameRate);
  if (FRAME_RATES.includes(rate)) next.frameRate = rate;
  if (typeof source.clean === 'boolean') next.clean = source.clean;
  if (typeof source.alpha === 'boolean') next.alpha = source.alpha;
  return next;
}

function ndiFrameSize(config) {
  return RESOLUTIONS[config.resolution] ?? RESOLUTIONS['1080p'];
}

/** Query string for the hidden output page that NDI captures. */
function ndiOutputQuery(config) {
  return {
    ndi: '1',
    ...(config.clean ? { clean: '1' } : {}),
    ...(config.alpha ? { alpha: '1' } : {}),
    profile: JSON.stringify({}),
  };
}

/**
 * Where the NDI runtime library may be, most specific first. ANTHEM_NDI_LIBRARY overrides
 * everything (a full path to the library file).
 */
function ndiLibraryCandidates({ platform = process.platform, arch = process.arch, env = process.env } = {}) {
  const list = [];
  if (env.ANTHEM_NDI_LIBRARY) list.push(env.ANTHEM_NDI_LIBRARY);
  if (platform === 'win32') {
    const file = arch === 'arm64' ? 'Processing.NDI.Lib.arm64.dll' : arch === 'ia32' ? 'Processing.NDI.Lib.x86.dll' : 'Processing.NDI.Lib.x64.dll';
    const programFiles = env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files';
    const dirs = [
      env.NDI_RUNTIME_DIR_V6,
      env.NDI_RUNTIME_DIR_V5,
      path.win32.join(programFiles, 'NDI', 'NDI 6 Runtime', 'v6'),
      path.win32.join(programFiles, 'NDI', 'NDI 5 Runtime', 'v5'),
    ].filter(Boolean);
    for (const dir of dirs) list.push(path.win32.join(dir, file));
    // Last resort: the normal DLL search path.
    list.push(file);
  } else if (platform === 'darwin') {
    list.push('/usr/local/lib/libndi.dylib', '/Library/NDI SDK for Apple/lib/macOS/libndi.dylib', 'libndi.dylib');
  } else {
    list.push('libndi.so.6', 'libndi.so.5', 'libndi.so', '/usr/lib/libndi.so', '/usr/local/lib/libndi.so');
  }
  return [...new Set(list)];
}

/**
 * Chromium hands us premultiplied BGRA. NDI wants straight (unpremultiplied) alpha, otherwise
 * soft edges of keyed text turn dark. Works in place. Opaque and fully clear pixels are skipped,
 * which is almost every pixel of a lyric frame.
 */
function unpremultiplyBgra(buffer) {
  const length = buffer.length - (buffer.length % 4);
  for (let i = 0; i < length; i += 4) {
    const alpha = buffer[i + 3];
    if (alpha === 255 || alpha === 0) continue;
    const scale = 255 / alpha;
    buffer[i] = Math.min(255, Math.round(buffer[i] * scale));
    buffer[i + 1] = Math.min(255, Math.round(buffer[i + 1] * scale));
    buffer[i + 2] = Math.min(255, Math.round(buffer[i + 2] * scale));
  }
  return buffer;
}

/** Without key + fill, every pixel is sent fully opaque (BGRX), so receivers never see holes. */
function fourCcFor(alpha) {
  return alpha ? fourCc('BGRA') : fourCc('BGRX');
}

function fourCc(code) {
  return (code.charCodeAt(0) | (code.charCodeAt(1) << 8) | (code.charCodeAt(2) << 16) | (code.charCodeAt(3) << 24)) >>> 0;
}

const FRAME_FORMAT_PROGRESSIVE = 1;
// NDIlib_send_timecode_synthesize: let NDI fill in the timecode.
const TIMECODE_SYNTHESIZE = 9223372036854775807n;

/** Loads the installed NDI runtime. Returns { api } or { error } and never throws. */
function loadNdiRuntime({ candidates = ndiLibraryCandidates(), exists = fs.existsSync, requireKoffi = () => require('koffi') } = {}) {
  let koffi;
  try {
    koffi = requireKoffi();
  } catch (error) {
    return { error: `The FFI module did not load (${error.message}).` };
  }
  let lib = null;
  let loadedFrom = '';
  const tried = [];
  for (const candidate of candidates) {
    const absolute = path.isAbsolute(candidate) || path.win32.isAbsolute(candidate);
    if (absolute && !exists(candidate)) continue;
    try {
      lib = koffi.load(candidate);
      loadedFrom = candidate;
      break;
    } catch (error) {
      tried.push(`${candidate}: ${error.message}`);
    }
  }
  if (!lib) return { error: 'NDI Runtime is not installed.', missing: true, tried };

  try {
    const SendCreate = koffi.struct({
      p_ndi_name: 'const char *',
      p_groups: 'const char *',
      clock_video: 'bool',
      clock_audio: 'bool',
    });
    const VideoFrame = koffi.struct({
      xres: 'int',
      yres: 'int',
      FourCC: 'uint32_t',
      frame_rate_N: 'int',
      frame_rate_D: 'int',
      picture_aspect_ratio: 'float',
      frame_format_type: 'int',
      timecode: 'int64_t',
      p_data: 'uint8_t *',
      line_stride_in_bytes: 'int',
      p_metadata: 'const char *',
      timestamp: 'int64_t',
    });
    const api = {
      initialize: lib.func('NDIlib_initialize', 'bool', []),
      version: lib.func('NDIlib_version', 'const char *', []),
      sendCreate: lib.func('NDIlib_send_create', 'void *', [koffi.pointer(SendCreate)]),
      sendDestroy: lib.func('NDIlib_send_destroy', 'void', ['void *']),
      sendVideo: lib.func('NDIlib_send_send_video_v2', 'void', ['void *', koffi.pointer(VideoFrame)]),
      connections: lib.func('NDIlib_send_get_no_connections', 'int', ['void *', 'uint32_t']),
      SendCreate,
      VideoFrame,
    };
    if (!api.initialize()) return { error: 'This computer\'s CPU is not supported by NDI.' };
    let version = '';
    try {
      version = api.version() || '';
    } catch {
      version = '';
    }
    return { api, loadedFrom, version };
  } catch (error) {
    return { error: `The NDI Runtime at ${loadedFrom} could not be used (${error.message}).` };
  }
}

/** One NDI source. send() drops a frame when the previous one is still being encoded. */
function createNdiSender(api, { name, width, height, frameRate, alpha }) {
  const instance = api.sendCreate({ p_ndi_name: name, p_groups: null, clock_video: false, clock_audio: false });
  if (!instance) throw new Error('NDI could not create the source.');
  let busy = false;
  let closed = false;
  let frames = 0;
  let dropped = 0;
  return {
    send(bgra, size = { width, height }) {
      if (closed) return false;
      if (busy) {
        dropped += 1;
        return false;
      }
      busy = true;
      const frame = {
        xres: size.width,
        yres: size.height,
        FourCC: fourCcFor(alpha),
        frame_rate_N: frameRate * 1000,
        frame_rate_D: 1000,
        picture_aspect_ratio: size.width / size.height,
        frame_format_type: FRAME_FORMAT_PROGRESSIVE,
        timecode: TIMECODE_SYNTHESIZE,
        p_data: bgra,
        line_stride_in_bytes: size.width * 4,
        p_metadata: null,
        timestamp: 0n,
      };
      // Encoding runs on a worker thread so the presenter's UI never waits on it. `bgra` stays
      // referenced by this closure until NDI is done with it.
      api.sendVideo.async(instance, frame, (error) => {
        busy = false;
        if (error) dropped += 1;
        frames += 1;
        void bgra;
        if (closed) api.sendDestroy(instance);
      });
      return true;
    },
    connections() {
      if (closed) return 0;
      try {
        return api.connections(instance, 0);
      } catch {
        return 0;
      }
    },
    stats() {
      return { frames, dropped };
    },
    close() {
      if (closed) return;
      closed = true;
      if (!busy) api.sendDestroy(instance);
    },
  };
}

module.exports = {
  NDI_RUNTIME_URL,
  NDI_HOME_URL,
  RESOLUTIONS,
  FRAME_RATES,
  DEFAULT_CONFIG,
  normalizeNdiConfig,
  ndiFrameSize,
  ndiOutputQuery,
  ndiLibraryCandidates,
  unpremultiplyBgra,
  fourCcFor,
  fourCc,
  loadNdiRuntime,
  createNdiSender,
};
