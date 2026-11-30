const { app, BrowserWindow, WebContentsView, dialog, ipcMain, screen, Menu, powerSaveBlocker, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const dgram = require('node:dgram');
const { createReadStream, existsSync, statSync } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { randomBytes } = require('node:crypto');
const os = require('node:os');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');

function diagnosticLogPath() {
  try {
    return path.join(app.getPath('userData'), 'anthem-diagnostics.log');
  } catch {
    return null;
  }
}

function appendDiagnostic(kind, value) {
  const target = diagnosticLogPath();
  if (!target) return;
  const detail = value instanceof Error ? value.stack || value.message : String(value);
  try {
    fs.appendFileSync(target, `[${new Date().toISOString()}] ${kind}\n${detail}\n\n`);
  } catch {
    // Diagnostics must never take down the presenter.
  }
}

process.on('uncaughtExceptionMonitor', (error) => appendDiagnostic('uncaughtException', error));
process.on('unhandledRejection', (reason) => appendDiagnostic('unhandledRejection', reason));

const isDev = Boolean(process.env.ANTHEM_PRESENTER_DEV_URL);
// Dev only: the Service Editor loads the web app's Vite dev server (hot reload, dev tools
// such as the annotate overlay) instead of the bundled build. Never used in packaged builds.
const webDevUrl = isDev ? (process.env.ANTHEM_WEB_DEV_URL || 'http://localhost:5173').replace(/\/+$/, '') : null;
// Dev only: ANTHEM_PRESENTER_LOCK_SIZE=1920x1080 locks the control window's CSS viewport to that
// size (to preview how it looks on such a monitor). If the screen is too small in DIPs, the page is
// zoomed out so the CSS viewport stays exactly that size. Unset = normal resizable window.
const lockSize = (() => {
  if (!isDev) return null;
  const match = /^(\d{3,5})x(\d{3,5})$/i.exec(String(process.env.ANTHEM_PRESENTER_LOCK_SIZE || '').trim());
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
})();
let controlZoom = 1;

// Only one presenter may own the projectors, the OSC port, and the cache.
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  app.quit();
}
app.on('second-instance', () => {
  if (controlWindow && !controlWindow.isDestroyed()) {
    if (controlWindow.isMinimized()) controlWindow.restore();
    controlWindow.focus();
  }
});
let controlWindow = null;
let editorView = null;
let editorServiceId = '';
let editorAttached = false;
let editorBase = '';
const EDITOR_TOP_OFFSET = 64;
let stageWindow = null;
// Optional operator preview on another monitor (mirrors the output, never counts as one).
let previewWindow = null;
let previewDisplayId = null;
/** The screen the fullscreen preview belongs on, kept while that screen is unplugged. */
let desiredPreviewDisplayId = null;
let outputWindows = [];
let outputDisplayIds = [];
let cleanOutputIds = [];
let outputProfiles = {};
let stageDisplayId = null;
let desiredStageDisplayId = null;
let lastState = null;
let assetServer = null;
let assetPort = 0;
let webServer = null;
let webPort = 0;
let webKey = '';
let webStageUrl = '';
let webRemoteUrl = '';
const webClients = new Set();
let powerBlockerId = null;
let editorServer = null;
let editorPort = 0;
let editorTarget = '';
let editorToken = '';
let quitConfirmed = false;

// Persistent presenter settings (LAN port/key, OSC) so Stream Deck, Companion,
// and paired phones keep working after a restart.
function settingsPath() {
  return path.join(app.getPath('userData'), 'presenter-settings.json');
}

function readSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  try {
    writeFileAtomicSync(settingsPath(), JSON.stringify(next, null, 2));
  } catch (error) {
    appendDiagnostic('settings-write', error);
  }
  return next;
}

function writeFileAtomicSync(target, contents) {
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, contents);
  try {
    const handle = fs.openSync(temp, 'r+');
    fs.fsyncSync(handle);
    fs.closeSync(handle);
  } catch {
    // fsync is best effort.
  }
  fs.renameSync(temp, target);
}

async function writeFileAtomic(target, contents) {
  const temp = `${target}.${process.pid}.tmp`;
  const handle = await fsp.open(temp, 'w');
  try {
    await handle.writeFile(contents);
    await handle.sync().catch(() => undefined);
  } finally {
    await handle.close();
  }
  await fsp.rename(temp, target);
}

let cacheRoot;
let servicesCache;
let mediaCache;
let fontsCache;

function ensureDirs() {
  if (!cacheRoot) {
    cacheRoot = path.join(app.getPath('userData'), 'anthem-cache');
    servicesCache = path.join(cacheRoot, 'services');
    mediaCache = path.join(cacheRoot, 'media');
    fontsCache = path.join(cacheRoot, 'fonts');
  }
  fs.mkdirSync(servicesCache, { recursive: true });
  fs.mkdirSync(mediaCache, { recursive: true });
  fs.mkdirSync(fontsCache, { recursive: true });
}

function assetBase() {
  return `http://127.0.0.1:${assetPort}`;
}

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.m4v': 'video/mp4',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.jfif': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
  }[ext] || 'application/octet-stream';
}

function startAssetServer() {
  return new Promise((resolve, reject) => {
    assetServer = http.createServer((request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Range');
      response.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
      response.setHeader('Cache-Control', 'private, max-age=3600');
      if (request.method === 'OPTIONS') {
        response.writeHead(204);
        response.end();
        return;
      }

      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const isFont = url.pathname.startsWith('/fonts/');
      const isBuiltIn = url.pathname.startsWith('/builtin/');
      if (!url.pathname.startsWith('/media/') && !isFont && !isBuiltIn) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }

      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length !== (isBuiltIn ? 2 : 3)) {
        response.writeHead(400);
        response.end('Bad path');
        return;
      }

      let root;
      let filePath;
      if (isBuiltIn) {
        // Built-in backgrounds ship inside the app (web-dist/backgrounds), so they work offline.
        root = builtInBackgroundsRoot();
        filePath = root ? path.resolve(root, decodeURIComponent(parts[1])) : '';
      } else {
        const [, id, filename] = parts;
        root = path.resolve(isFont ? fontsCache : mediaCache, id);
        filePath = path.resolve(root, decodeURIComponent(filename));
      }
      if (!root || !filePath.startsWith(path.resolve(root) + path.sep) || !existsSync(filePath)) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }

      const size = statSync(filePath).size;
      const type = mimeFor(filePath);
      const range = request.headers.range;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match) {
          let start = match[1] ? Number(match[1]) : 0;
          let end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
          if (!match[1] && match[2]) {
            // Suffix range: the last N bytes.
            start = Math.max(0, size - Number(match[2]));
            end = size - 1;
          }
          if (start >= size || start > end) {
            response.writeHead(416, { 'Content-Range': `bytes */${size}` });
            response.end();
            return;
          }
          response.writeHead(206, {
            'Content-Type': type,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
          });
          createReadStream(filePath, { start, end }).pipe(response);
          return;
        }
      }

      response.writeHead(200, {
        'Content-Type': type,
        'Content-Length': size,
        'Accept-Ranges': 'bytes',
      });
      createReadStream(filePath).pipe(response);
    });

    assetServer.once('error', reject);
    assetServer.listen(0, '127.0.0.1', () => {
      assetPort = assetServer.address().port;
      resolve();
    });
  });
}

function localAddress() {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address;
    }
  }
  return '127.0.0.1';
}

function contentMime(file) {
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.json': 'application/json',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
  }[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function broadcastWebState() {
  if (!lastState) return;
  const frame = `data: ${JSON.stringify(lastState)}\n\n`;
  for (const response of webClients) {
    try {
      response.write(frame);
    } catch {
      webClients.delete(response);
    }
  }
}

let oscSocket = null;
let oscPort = Number(process.env.ANTHEM_OSC_PORT || 9000);
let oscEnabled = true;
let oscStatus = 'starting';
let oscAllowedHosts = [];

const OSC_COMMANDS = {
  '/anthem/next': 'next',
  '/anthem/prev': 'prev',
  '/anthem/go': 'go-live',
  '/anthem/golive': 'go-live',
  '/anthem/live': 'go-live',
  '/anthem/black': 'black',
  '/anthem/logo': 'logo',
  '/anthem/stop': 'stop',
  '/anthem/clear': 'clear-quick',
  '/anthem/clearquick': 'clear-quick',
};

function padOsc(value) {
  const bytes = Buffer.from(value, 'utf8');
  const padded = Buffer.alloc(bytes.length + (4 - (bytes.length % 4)));
  bytes.copy(padded);
  return padded;
}

function encodeOsc(address, args = []) {
  const tags = [','];
  const payload = [];
  for (const arg of args) {
    if (typeof arg === 'number' && Number.isInteger(arg)) {
      tags.push('i');
      const buffer = Buffer.alloc(4);
      buffer.writeInt32BE(arg, 0);
      payload.push(buffer);
    } else if (typeof arg === 'number') {
      tags.push('f');
      const buffer = Buffer.alloc(4);
      buffer.writeFloatBE(arg, 0);
      payload.push(buffer);
    } else if (typeof arg === 'string') {
      tags.push('s');
      payload.push(padOsc(arg));
    }
  }
  return Buffer.concat([padOsc(address), padOsc(tags.join('')), ...payload]);
}

function sendOsc(target) {
  if (!target || !target.host || !target.address) return false;
  const socket = dgram.createSocket('udp4');
  const packet = encodeOsc(String(target.address), Array.isArray(target.args) ? target.args : []);
  try {
    socket.send(packet, Number(target.port) || 9999, String(target.host), () => socket.close());
  } catch {
    try {
      socket.close();
    } catch {
      // Ignore.
    }
    return false;
  }
  return true;
}

function startOsc() {
  if (oscSocket) return;
  const socket = dgram.createSocket('udp4');
  oscSocket = socket;
  socket.on('error', (error) => {
    console.error('[anthem-presenter] OSC listener error', error.message);
    oscStatus = `error: ${error.message}`;
    appendDiagnostic('osc', error);
    try {
      socket.close();
    } catch {
      // Ignore.
    }
    if (oscSocket === socket) oscSocket = null;
  });
  socket.on('message', (message, remote) => {
    try {
      if (oscAllowedHosts.length > 0 && !oscAllowedHosts.includes(remote.address)) return;
      let end = message.indexOf(0);
      if (end < 0) end = message.length;
      const address = message.subarray(0, end).toString('utf8').trim().toLowerCase();
      const command = OSC_COMMANDS[address];
      if (!command || !controlWindow || controlWindow.isDestroyed()) return;
      controlWindow.webContents.send('remote-command', command);
    } catch {
      // Ignore malformed OSC packets.
    }
  });
  socket.bind(oscPort, '0.0.0.0', () => {
    oscStatus = 'listening';
    console.log(`[anthem-presenter] OSC listening on udp/${oscPort}`);
  });
}

function stopOsc() {
  if (!oscSocket) return;
  try {
    oscSocket.close();
  } catch {
    // Ignore.
  }
  oscSocket = null;
  oscStatus = 'off';
}

function configureOsc(config = {}) {
  if (typeof config.enabled === 'boolean') oscEnabled = config.enabled;
  const port = Number(config.port);
  if (Number.isInteger(port) && port > 0 && port < 65536) oscPort = port;
  if (Array.isArray(config.allowedHosts)) {
    oscAllowedHosts = config.allowedHosts.map((host) => String(host).trim()).filter(Boolean);
  }
  stopOsc();
  if (oscEnabled) startOsc();
  writeSettings({ osc: { enabled: oscEnabled, port: oscPort, allowedHosts: oscAllowedHosts } });
  return { enabled: oscEnabled, port: oscPort, allowedHosts: oscAllowedHosts, status: oscStatus };
}

const REMOTE_COMMANDS = ['next', 'prev', 'go-live', 'stop', 'black', 'logo', 'clear', 'clear-quick', 'goto', 'quick', 'arrangement', 'video-toggle', 'video-restart'];

function forwardRemoteCommand(type, payload) {
  if (controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send('remote-command', payload ? { type, ...payload } : type);
  }
}

function listenWithFallback(server, preferredPort, host) {
  return new Promise((resolve, reject) => {
    const tryPort = (port, allowFallback) => {
      const onError = (error) => {
        server.removeListener('listening', onListening);
        if (allowFallback && error && error.code === 'EADDRINUSE') {
          tryPort(0, false);
        } else {
          reject(error);
        }
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve(server.address().port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    };
    tryPort(preferredPort || 0, Boolean(preferredPort));
  });
}

function startWebServer() {
  return new Promise((resolve, reject) => {
    const distRoot = path.join(__dirname, '..', 'dist');
    const saved = readSettings();
    webKey = typeof saved.webKey === 'string' && /^[0-9A-F]{8}$/.test(saved.webKey)
      ? saved.webKey
      : randomBytes(4).toString('hex').toUpperCase();
    if (webKey !== saved.webKey) writeSettings({ webKey });
    webServer = http.createServer((request, response) => {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const suppliedKey = url.searchParams.get('key') ?? '';

      if (url.pathname === '/api/events') {
        if (suppliedKey !== webKey) {
          response.writeHead(401);
          response.end('Invalid access key');
          return;
        }
        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        webClients.add(response);
        if (lastState) response.write(`data: ${JSON.stringify(lastState)}\n\n`);
        const heartbeat = setInterval(() => {
          try {
            response.write(': keep-alive\n\n');
          } catch {
            clearInterval(heartbeat);
          }
        }, 20000);
        request.on('close', () => {
          clearInterval(heartbeat);
          webClients.delete(response);
        });
        return;
      }

      if (url.pathname === '/api/status') {
        if (suppliedKey !== webKey) {
          response.writeHead(401);
          response.end('Invalid access key');
          return;
        }
        const state = lastState;
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(
          JSON.stringify({
            live: Boolean(state?.live),
            black: Boolean(state?.black),
            clear: Boolean(state?.clear),
            quick: Boolean(state?.quickSlide),
            index: state?.index ?? 0,
            total: state?.total ?? 0,
            itemTitle: state?.itemTitle ?? '',
            currentText: state?.currentText ?? '',
            nextText: state?.nextText ?? '',
          }),
        );
        return;
      }

      if (url.pathname === '/api/command' && request.method === 'GET') {
        if (suppliedKey !== webKey) {
          response.writeHead(401);
          response.end('Invalid access key');
          return;
        }
        const type = url.searchParams.get('type') ?? '';
        if (!REMOTE_COMMANDS.includes(type)) {
          response.writeHead(400);
          response.end('Unknown command');
          return;
        }
        const index = Number(url.searchParams.get('index'));
        forwardRemoteCommand(type, type === 'goto' && Number.isInteger(index) ? { index } : null);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ok: true, type }));
        return;
      }

      if (url.pathname === '/api/command' && request.method === 'POST') {
        let body = '';
        request.on('data', (chunk) => {
          body += String(chunk);
          if (body.length > 10000) request.destroy();
        });
        request.on('end', () => {
          if (suppliedKey !== webKey) {
            response.writeHead(401);
            response.end('Invalid access key');
            return;
          }
          try {
            const payload = JSON.parse(body);
            if (!REMOTE_COMMANDS.includes(payload.type)) {
              response.writeHead(400);
              response.end('Unknown command');
              return;
            }
            const extra = {};
            if (payload.type === 'goto' && Number.isInteger(payload.index)) extra.index = payload.index;
            if (payload.type === 'quick' && typeof payload.text === 'string') extra.text = payload.text.slice(0, 500);
            if (payload.type === 'arrangement' && typeof payload.text === 'string') extra.text = payload.text.slice(0, 80);
            forwardRemoteCommand(payload.type, Object.keys(extra).length ? extra : null);
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ ok: true }));
          } catch {
            response.writeHead(400);
            response.end('Invalid JSON');
          }
        });
        return;
      }

      if (!existsSync(distRoot)) {
        response.writeHead(503);
        response.end('Build the presenter first: npm run build:presenter');
        return;
      }

      const requested = url.pathname === '/' ? '/index.html' : url.pathname;
      const filePath = path.resolve(distRoot, `.${decodeURIComponent(requested)}`);
      if (!filePath.startsWith(path.resolve(distRoot) + path.sep) || !existsSync(filePath) || !statSync(filePath).isFile()) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      response.writeHead(200, { 'Content-Type': contentMime(filePath), 'Cache-Control': 'no-cache' });
      createReadStream(filePath).pipe(response);
    });

    const preferredPort = Number(readSettings().webPort) || 8787;
    listenWithFallback(webServer, preferredPort, '0.0.0.0')
      .then((port) => {
        webPort = port;
        if (port !== preferredPort) {
          appendDiagnostic('web-port', `Port ${preferredPort} was busy; using ${port} for this session.`);
        }
        const base = `http://${localAddress()}:${webPort}`;
        webStageUrl = `${base}/?mode=webstage&key=${webKey}`;
        webRemoteUrl = `${base}/?mode=webremote&key=${webKey}`;
        console.log(`[anthem-presenter] stage: ${webStageUrl}`);
        console.log(`[anthem-presenter] remote: ${webRemoteUrl}`);
        resolve();
      })
      .catch(reject);
  });
}

// Automated checks run the app without showing windows on the operator's screen:
// ANTHEM_PRESENTER_HIDDEN=1 keeps every window hidden and renders it offscreen at full frame rate.
const TEST_HIDDEN = process.env.ANTHEM_PRESENTER_HIDDEN === '1';
function hiddenForTests() {
  return TEST_HIDDEN ? { show: false, fullscreen: false, alwaysOnTop: false } : {};
}
/** Hidden test windows stay put at their bounds (fullscreen would jump to the real monitor). */
function goFullScreen(win) {
  if (!TEST_HIDDEN) win.setFullScreen(true);
}
function hiddenWebPreferences() {
  return TEST_HIDDEN ? { offscreen: true, backgroundThrottling: false } : {};
}

/**
 * Hidden test mode only: ANTHEM_PRESENTER_FAKE_DISPLAYS (JSON list of { id, label, x, y, width, height })
 * stands in for the connected screens, so screen roles and hot-plug can be tested on one monitor.
 */
let fakeDisplays = null;
function toFakeDisplay(item, index) {
  const bounds = { x: Number(item.x) || 0, y: Number(item.y) || 0, width: Number(item.width) || 1920, height: Number(item.height) || 1080 };
  return { id: Number(item.id) || index + 1, label: String(item.label || `Fake ${index + 1}`), bounds, workArea: bounds, size: { width: bounds.width, height: bounds.height }, scaleFactor: 1 };
}
if (TEST_HIDDEN && process.env.ANTHEM_PRESENTER_FAKE_DISPLAYS) {
  try {
    fakeDisplays = JSON.parse(process.env.ANTHEM_PRESENTER_FAKE_DISPLAYS).map(toFakeDisplay);
  } catch {
    fakeDisplays = null;
  }
}
function allDisplays() {
  return fakeDisplays ?? screen.getAllDisplays();
}
function primaryDisplay() {
  if (!fakeDisplays) return screen.getPrimaryDisplay();
  return fakeDisplays.find((display) => display.bounds.x === 0 && display.bounds.y === 0) ?? fakeDisplays[0];
}
/** The display that holds most of a window (like screen.getDisplayMatching, but fake-display aware). */
function displayForBounds(bounds) {
  if (!fakeDisplays) return screen.getDisplayMatching(bounds);
  let best = primaryDisplay();
  let bestArea = -1;
  for (const display of fakeDisplays) {
    const b = display.bounds;
    const w = Math.max(0, Math.min(bounds.x + bounds.width, b.x + b.width) - Math.max(bounds.x, b.x));
    const h = Math.max(0, Math.min(bounds.y + bounds.height, b.y + b.height) - Math.max(bounds.y, b.y));
    if (w * h > bestArea) {
      best = display;
      bestArea = w * h;
    }
  }
  return best;
}
function controlDisplayId() {
  if (!controlWindow || controlWindow.isDestroyed()) return null;
  return String(displayForBounds(controlWindow.getBounds()).id);
}

/** Move the operator window onto a display (maximized there), keeping its size when it fits. */
function moveControlTo(displayId) {
  if (!controlWindow || controlWindow.isDestroyed()) return false;
  const display = allDisplays().find((item) => String(item.id) === String(displayId));
  if (!display) return false;
  if (controlDisplayId() === String(display.id)) return true;
  const work = display.workArea;
  const wasMaximized = controlWindow.isMaximized();
  if (controlWindow.isFullScreen()) controlWindow.setFullScreen(false);
  if (wasMaximized) controlWindow.unmaximize();
  const [width, height] = controlWindow.getSize();
  const w = Math.min(width, work.width);
  const h = Math.min(height, work.height);
  controlWindow.setBounds({ x: work.x + Math.round((work.width - w) / 2), y: work.y + Math.round((work.height - h) / 2), width: w, height: h });
  if (wasMaximized && !TEST_HIDDEN) controlWindow.maximize();
  return true;
}

/** Display ids that show a window the operator can't use (audience outputs, stage, fullscreen preview). */
function occupiedDisplayIds() {
  const ids = new Set(outputWindows.filter((win) => !win.isDestroyed()).map((win) => win.anthemDisplayId));
  if (stageWindow && !stageWindow.isDestroyed() && stageDisplayId !== null) ids.add(String(stageDisplayId));
  if (previewWindow && !previewWindow.isDestroyed() && previewDisplayId !== null) ids.add(String(previewDisplayId));
  return ids;
}

/**
 * After a screen is unplugged Windows moves its windows elsewhere. If the operator window ended up
 * under an audience output, move it to a screen that is free (Windows' main display first). The
 * audience output itself is never moved onto the operator's screen.
 */
function rescueControlWindow() {
  const current = controlDisplayId();
  if (current === null) return;
  const occupied = occupiedDisplayIds();
  if (!occupied.has(current)) return;
  const displays = allDisplays();
  const primary = primaryDisplay();
  const free = [primary, ...displays].find((display) => display && !occupied.has(String(display.id)));
  if (free) {
    moveControlTo(free.id);
    if (!controlWindow.isDestroyed()) controlWindow.webContents.send('control-moved', { displayId: free.id });
  }
}

let identifyWindows = [];
/** Flash a big number on each physical screen so the operator can tell them apart. */
function identifyDisplays(entries) {
  for (const win of identifyWindows) if (!win.isDestroyed()) win.destroy();
  identifyWindows = [];
  const displays = allDisplays();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const display = displays.find((item) => String(item.id) === String(entry.id));
    if (!display) continue;
    const number = String(entry.number ?? '').slice(0, 3);
    const caption = String(entry.caption ?? '').slice(0, 80);
    const escape = (value) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
    const html = `<!doctype html><meta charset="utf-8"><style>
      html,body{margin:0;height:100%;background:rgba(8,10,16,.72);color:#fff;font-family:"Segoe UI",system-ui,sans-serif;overflow:hidden}
      body{display:grid;place-items:center;text-align:center}
      .n{font-size:min(60vh,60vw);font-weight:800;line-height:1;text-shadow:0 0 40px rgba(0,0,0,.6)}
      .c{font-size:min(5vh,5vw);opacity:.85;margin-top:2vh}
      .f{position:fixed;inset:0;border:1.2vmin solid #7aa2ff;box-sizing:border-box}
    </style><div class="f"></div><div><div class="n">${escape(number)}</div><div class="c">${escape(caption)}</div></div>`;
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: { ...hiddenWebPreferences(), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.anthemDisplayId = String(display.id);
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    if (!TEST_HIDDEN) win.once('ready-to-show', () => win.showInactive());
    identifyWindows.push(win);
  }
  const shown = identifyWindows.slice();
  setTimeout(() => {
    for (const win of shown) if (!win.isDestroyed()) win.destroy();
    identifyWindows = identifyWindows.filter((win) => !shown.includes(win));
  }, 2600);
  return identifyWindows.map((win) => win.anthemDisplayId);
}

function loadView(win, mode, extraQuery = {}) {
  if (isDev) {
    const query = new URLSearchParams({ mode, ...extraQuery });
    win.loadURL(`${process.env.ANTHEM_PRESENTER_DEV_URL}?${query.toString()}`);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { mode, ...extraQuery } });
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(process.env.ANTHEM_PRESENTER_DEV_URL) : url.startsWith('file:');
    if (!allowed) event.preventDefault();
  });
  win.webContents.on('render-process-gone', () => {
    setTimeout(() => {
      if (!win.isDestroyed()) win.reload();
    }, 750);
  });
}

function sendStateTo(win) {
  if (win && !win.isDestroyed() && lastState) {
    win.webContents.send('presentation-state', lastState);
  }
}

function broadcastState() {
  for (const win of outputWindows) sendStateTo(win);
  sendStateTo(stageWindow);
  sendStateTo(previewWindow);
  broadcastWebState();
  if (controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send('presenter-state', {
      outputs: outputWindows.length,
      stage: Boolean(stageWindow),
    });
  }
}

function closeOutputs(clearAssignments = true) {
  for (const win of outputWindows) {
    if (!win.isDestroyed()) win.close();
  }
  outputWindows = [];
  if (clearAssignments) {
    outputDisplayIds = [];
    cleanOutputIds = [];
    outputProfiles = {};
    audioOutputId = null;
  }
  if (powerBlockerId !== null) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
  broadcastState();
}

let audioOutputId = null;

function outputQuery(displayId) {
  const cleanSet = new Set(cleanOutputIds.map(String));
  const profile = outputProfiles[String(displayId)] ?? {};
  const soundId = audioOutputId !== null ? String(audioOutputId) : String(outputDisplayIds[0] ?? '');
  return {
    ...(cleanSet.has(String(displayId)) ? { clean: '1' } : {}),
    ...(profile.safeArea ? { safe: '1' } : {}),
    ...(String(displayId) === soundId ? { audio: '1' } : {}),
    profile: JSON.stringify(profile),
  };
}

function outputKey(displayId) {
  return JSON.stringify(outputQuery(displayId));
}

function createOutputWindow(display) {
  const win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    fullscreen: true,
    backgroundColor: '#000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    ...hiddenForTests(),
    webPreferences: {
      ...hiddenWebPreferences(),
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.anthemDisplayId = String(display.id);
  win.anthemKey = outputKey(display.id);
  win.setMenuBarVisibility(false);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setBounds(display.bounds);
  goFullScreen(win);
  if (!TEST_HIDDEN) win.showInactive();
  win.webContents.setAudioMuted(false);
  win.webContents.on('did-finish-load', () => sendStateTo(win));
  win.on('unresponsive', () => {
    console.warn('[anthem-presenter] output window unresponsive; reloading');
    setTimeout(() => {
      if (!win.isDestroyed()) win.reload();
    }, 1000);
  });
  win.on('closed', () => {
    outputWindows = outputWindows.filter((item) => item !== win);
    broadcastState();
  });
  loadView(win, 'output', outputQuery(display.id));
  return win;
}

/**
 * Bring the output windows in line with the wanted displays without touching
 * windows that are already correct. Unplugging one projector must never
 * reload or blank the other one.
 */
function reconcileOutputs() {
  const displays = allDisplays();
  const wanted = outputDisplayIds
    .map((id) => displays.find((display) => String(display.id) === String(id)))
    .filter(Boolean);
  const wantedIds = new Set(wanted.map((display) => String(display.id)));

  for (const win of [...outputWindows]) {
    const display = displays.find((item) => String(item.id) === win.anthemDisplayId);
    const healthy = !win.isDestroyed() && !win.webContents.isCrashed();
    if (!healthy || !wantedIds.has(win.anthemDisplayId) || win.anthemKey !== outputKey(win.anthemDisplayId)) {
      if (!win.isDestroyed()) win.destroy();
      outputWindows = outputWindows.filter((item) => item !== win);
      continue;
    }
    if (display) {
      const bounds = win.getBounds();
      const target = display.bounds;
      if (bounds.x !== target.x || bounds.y !== target.y || bounds.width !== target.width || bounds.height !== target.height) {
        win.setBounds(target);
        goFullScreen(win);
      }
    }
  }

  for (const display of wanted) {
    if (!outputWindows.some((win) => win.anthemDisplayId === String(display.id))) {
      outputWindows.push(createOutputWindow(display));
    }
  }

  if (outputWindows.length > 0 && powerBlockerId === null) {
    powerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  } else if (outputWindows.length === 0 && powerBlockerId !== null) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
  broadcastState();
  return outputWindows.length;
}

function createOutputs(displayIds, cleanIds = cleanOutputIds, profiles = outputProfiles, soundId = audioOutputId) {
  outputDisplayIds = [...new Set(displayIds.map(String))];
  cleanOutputIds = [...new Set((cleanIds || []).map(String))];
  outputProfiles = profiles && typeof profiles === 'object' ? profiles : {};
  audioOutputId = soundId !== null && soundId !== undefined && outputDisplayIds.includes(String(soundId)) ? String(soundId) : null;
  return reconcileOutputs();
}

function closeStage(clearAssignment = true) {
  if (stageWindow && !stageWindow.isDestroyed()) stageWindow.close();
  stageWindow = null;
  stageDisplayId = null;
  if (clearAssignment) desiredStageDisplayId = null;
  broadcastState();
}

function closePreview(clearAssignment = true) {
  const closing = previewWindow;
  previewWindow = null;
  previewDisplayId = null;
  if (clearAssignment) desiredPreviewDisplayId = null;
  if (closing && !closing.isDestroyed()) closing.close();
}

/** Shows the audience output (with its transitions) on another screen for the operator. */
function createPreview(displayId) {
  closePreview();
  const display = allDisplays().find((item) => String(item.id) === String(displayId));
  previewDisplayId = display ? display.id : null;
  desiredPreviewDisplayId = previewDisplayId;
  previewWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    x: display ? display.bounds.x : undefined,
    y: display ? display.bounds.y : undefined,
    fullscreen: Boolean(display),
    frame: !display,
    title: 'Anthem audience preview',
    backgroundColor: '#000000',
    ...hiddenForTests(),
    webPreferences: {
      ...hiddenWebPreferences(),
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  if (display) {
    previewWindow.setBounds(display.bounds);
    goFullScreen(previewWindow);
  }
  previewWindow.webContents.on('did-finish-load', () => sendStateTo(previewWindow));
  const thisPreview = previewWindow;
  previewWindow.on('closed', () => {
    // Closed by closePreview (replaced, or its screen was unplugged): nothing to report.
    if (previewWindow !== thisPreview) return;
    previewWindow = null;
    previewDisplayId = null;
    desiredPreviewDisplayId = null;
    if (controlWindow && !controlWindow.isDestroyed()) controlWindow.webContents.send('preview-closed');
  });
  loadView(previewWindow, 'output', { preview: '1' });
  return true;
}

let stageAspect = 'auto';
function createStage(displayId, options) {
  if (options && typeof options === 'object' && typeof options.aspect === 'string') stageAspect = options.aspect;
  closeStage(false);
  const display = allDisplays().find((item) => String(item.id) === String(displayId));
  stageDisplayId = display ? display.id : null;
  desiredStageDisplayId = stageDisplayId;
  stageWindow = new BrowserWindow({
    width: 1180,
    height: 800,
    x: display ? display.bounds.x : undefined,
    y: display ? display.bounds.y : undefined,
    fullscreen: Boolean(display),
    frame: !display,
    backgroundColor: '#07090d',
    alwaysOnTop: Boolean(display),
    ...hiddenForTests(),
    webPreferences: {
      ...hiddenWebPreferences(),
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  if (display) {
    stageWindow.setBounds(display.bounds);
    goFullScreen(stageWindow);
    stageWindow.setAlwaysOnTop(true, 'screen-saver');
  }

  stageWindow.webContents.on('did-finish-load', () => sendStateTo(stageWindow));
  stageWindow.on('unresponsive', () => {
    console.warn('[anthem-presenter] stage window unresponsive; reloading');
    setTimeout(() => {
      if (stageWindow && !stageWindow.isDestroyed()) stageWindow.reload();
    }, 1000);
  });
  stageWindow.on('closed', () => {
    stageWindow = null;
    stageDisplayId = null;
    broadcastState();
  });
  loadView(stageWindow, 'stage', stageAspect !== 'auto' ? { aspect: stageAspect } : {});
  broadcastState();
  return true;
}

function normalizeServer(value) {
  const trimmed = String(value || '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Enter the Anthem server address.');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function layoutEditorView() {
  if (!editorView || !controlWindow || controlWindow.isDestroyed()) return;
  const [width, height] = controlWindow.getContentSize();
  // The presenter's top bar is EDITOR_TOP_OFFSET CSS px; with a dev size lock it is zoomed too.
  const top = Math.round(EDITOR_TOP_OFFSET * controlZoom);
  editorView.setBounds({
    x: 0,
    y: top,
    width,
    height: Math.max(0, height - top),
  });
}

/**
 * Dev size lock for one webContents: device emulation (as in DevTools device mode) fixes the page's
 * CSS viewport at exactly viewSize and scales it by controlZoom to fit the window. It applies only to
 * this webContents, so output/stage windows on the same origin are unaffected.
 */
function applyLockZoom(contents, viewSize = lockSize) {
  if (!lockSize || !contents || contents.isDestroyed()) return;
  contents.enableDeviceEmulation({
    screenPosition: 'desktop',
    screenSize: { width: lockSize.width, height: lockSize.height },
    viewPosition: { x: 0, y: 0 },
    viewSize: { width: viewSize.width, height: viewSize.height },
    deviceScaleFactor: 0,
    scale: controlZoom,
  });
}

/**
 * Dev size lock for the Services editor view. Device emulation on a WebContentsView crashes Electron
 * natively (Chromium abort), so this view uses a plain per-view zoom instead: same scale as the control
 * window, giving it a ~lockSize.width CSS px viewport (±1px from rounding at fractional Windows scaling).
 */
function applyEditorLockZoom(contents) {
  if (!lockSize || !contents || contents.isDestroyed()) return;
  contents.setZoomMode('isolated');
  contents.setZoomFactor(controlZoom);
}

/** Dev size lock: content area = lockSize × zoom, zoom chosen so it fits the display's work area. */
function applyControlLock() {
  if (!lockSize || !controlWindow || controlWindow.isDestroyed()) return;
  const work = screen.getDisplayMatching(controlWindow.getBounds()).workArea;
  const [outerWidth, outerHeight] = controlWindow.getSize();
  const [contentWidth, contentHeight] = controlWindow.getContentSize();
  const frameWidth = outerWidth - contentWidth;
  const frameHeight = outerHeight - contentHeight;
  const fit = Math.min(1, (work.width - frameWidth) / lockSize.width, (work.height - frameHeight) / lockSize.height);
  const scale = screen.getDisplayMatching(controlWindow.getBounds()).scaleFactor || 1;
  // Pick the largest content size that fits where width, height and their physical pixels are
  // all whole numbers, so the page sees exactly lockSize CSS px (no ±1px rounding at 125% etc.).
  let width = Math.floor(lockSize.width * fit);
  let height = Math.round((lockSize.height * width) / lockSize.width);
  for (let candidate = width; candidate > width - 400 && candidate > 0; candidate -= 1) {
    const candidateHeight = (lockSize.height * candidate) / lockSize.width;
    const whole = (value) => Math.abs(value - Math.round(value)) < 1e-6;
    if (whole(candidateHeight) && whole(candidate * scale) && whole(candidateHeight * scale)) {
      width = candidate;
      height = candidateHeight;
      break;
    }
  }
  controlZoom = width / lockSize.width;
  if (controlWindow.isMaximized()) controlWindow.unmaximize();
  // At fractional Windows scaling, making the window non-resizable or pinning min/max sizes changes
  // the content area by a couple of DIP. So the size is set once and user resizes are blocked in
  // 'will-resize' (registered in createControlWindow) instead.
  controlWindow.setMaximizable(false);
  controlWindow.setFullScreenable(false);
  controlWindow.setMinimumSize(1, 1);
  controlWindow.setContentSize(width, height);
  const [finalWidth, finalHeight] = controlWindow.getSize();
  controlWindow.setPosition(
    Math.round(work.x + Math.max(0, (work.width - finalWidth) / 2)),
    Math.round(work.y + Math.max(0, (work.height - finalHeight) / 2)),
  );
  applyLockZoom(controlWindow.webContents);
  if (editorView) applyEditorLockZoom(editorView.webContents);
  layoutEditorView();
  console.log(
    `[anthem-presenter] dev size lock ${lockSize.width}x${lockSize.height}: content ${width}x${height} DIP (actual ${controlWindow.getContentSize().join('x')}), scale ${scale}, zoom ${controlZoom.toFixed(4)}`,
  );
}

function webDistRoot() {
  const candidates = [
    path.join(__dirname, '..', 'web-dist'),
    path.join(__dirname, '..', '..', 'web', 'dist'),
  ];
  return candidates.find((candidate) => existsSync(path.join(candidate, 'index.html'))) ?? null;
}

const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'cookie',
  'origin',
  'referer',
]);

function proxyEditorApi(request, response, url) {
  if (!editorTarget) {
    response.writeHead(503, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: 'Sign in to the Anthem server in the presenter first.' }));
    return;
  }
  // The embedded editor shares the presenter's session. Signing out inside the
  // editor must not revoke the booth's token.
  if (url.pathname === '/api/auth/logout') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
    return;
  }
  const target = new URL(url.pathname + url.search, editorTarget);
  const transport = target.protocol === 'https:' ? require('node:https') : http;
  const headers = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (!HOP_HEADERS.has(name.toLowerCase()) && value !== undefined) headers[name] = value;
  }
  if (editorToken) headers.authorization = `Bearer ${editorToken}`;
  const upstream = transport.request(
    target,
    { method: request.method, headers },
    (upstreamResponse) => {
      const outHeaders = {};
      for (const [name, value] of Object.entries(upstreamResponse.headers)) {
        const lower = name.toLowerCase();
        if (lower === 'set-cookie' || HOP_HEADERS.has(lower)) continue;
        outHeaders[name] = value;
      }
      response.writeHead(upstreamResponse.statusCode || 502, outHeaders);
      upstreamResponse.pipe(response);
    },
  );
  upstream.on('error', (error) => {
    if (!response.headersSent) {
      response.writeHead(502, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: `The Anthem server is not reachable (${error.message}).` }));
    } else {
      response.destroy();
    }
  });
  request.on('aborted', () => upstream.destroy());
  request.pipe(upstream);
}

function startEditorServer() {
  if (editorServer) return Promise.resolve(editorPort);
  return new Promise((resolve, reject) => {
    editorServer = http.createServer((request, response) => {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        proxyEditorApi(request, response, url);
        return;
      }
      const root = webDistRoot();
      if (!root) {
        response.writeHead(503);
        response.end('The bundled web app is missing.');
        return;
      }
      const requested = decodeURIComponent(url.pathname);
      let filePath = path.resolve(root, `.${requested}`);
      if (!filePath.startsWith(path.resolve(root) + path.sep) || !existsSync(filePath) || !statSync(filePath).isFile()) {
        // Single-page app: every unknown non-file route is the app shell.
        if (path.extname(requested)) {
          response.writeHead(404);
          response.end('Not found');
          return;
        }
        filePath = path.join(root, 'index.html');
      }
      response.writeHead(200, {
        'Content-Type': contentMime(filePath),
        'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'private, max-age=3600',
      });
      createReadStream(filePath).pipe(response);
    });
    editorServer.once('error', reject);
    editorServer.listen(0, '127.0.0.1', () => {
      editorPort = editorServer.address().port;
      resolve(editorPort);
    });
  });
}

async function openServiceEditor({ serverUrl, token, serviceId, route }) {
  if (!controlWindow || controlWindow.isDestroyed()) throw new Error('The presenter window is not available.');
  const remoteBase = normalizeServer(serverUrl);
  if (!token) throw new Error('Sign in to edit the service.');
  // Prefer the web app bundled with this presenter, served locally and proxied
  // to the server, so the editor is the same build as the presenter and works
  // even when the server has no built web app. Fall back to the server's copy.
  const health = await fetch(`${remoteBase}/api/health`, { cache: 'no-store' }).catch(() => null);
  if (!health || !health.ok) {
    throw new Error('The Anthem server is not reachable. The Service Editor needs the server; presenting still works offline.');
  }
  editorTarget = remoteBase;
  editorToken = token;
  let base = remoteBase;
  // Dev: use the web Vite dev server when it is running (it proxies /api to the local server).
  const useWebDev = webDevUrl
    ? await fetch(`${webDevUrl}/`, { cache: 'no-store' }).then((response) => response.ok).catch(() => false)
    : false;
  if (useWebDev) {
    base = webDevUrl;
    await session.defaultSession.cookies.set({
      url: webDevUrl,
      name: 'anthem_session',
      value: token,
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: webDevUrl.startsWith('https://'),
    });
  } else if (webDistRoot()) {
    await startEditorServer();
    base = `http://127.0.0.1:${editorPort}`;
  }
  // Fallback path (server-hosted editor) authenticates with the session cookie.
  await session.defaultSession.cookies.set({
    url: remoteBase,
    name: 'anthem_session',
    value: token,
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: remoteBase.startsWith('https://'),
  });
  if (editorView && !editorView.webContents.isDestroyed() && editorBase && editorBase !== base) {
    editorView.webContents.close();
    editorView = null;
    editorAttached = false;
  }
  editorBase = base;
  if (!editorView || editorView.webContents.isDestroyed()) {
    editorView = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // One narrow bridge: open the SongSelect panel from the Songs page (see editor-preload.cjs).
        preload: path.join(__dirname, 'editor-preload.cjs'),
      },
    });
    editorView.setBackgroundColor('#0b0d12');
    editorView.webContents.setUserAgent(`${editorView.webContents.getUserAgent()} AnthemPresenter/${app.getVersion()}`);
    editorView.webContents.setWindowOpenHandler(({ url }) => {
      // Share/audience/signage links open in the system browser.
      if (/^https?:\/\//i.test(url)) void require('electron').shell.openExternal(url);
      return { action: 'deny' };
    });
    if (lockSize) {
      editorView.webContents.on('did-finish-load', () => {
        applyEditorLockZoom(editorView?.webContents);
        setTimeout(() => {
          if (!editorView || editorView.webContents.isDestroyed()) return;
          editorView.webContents
            .executeJavaScript('[window.innerWidth, window.innerHeight]')
            .then(([w, h]) => console.log(`[anthem-presenter] dev size lock: Services editor viewport ${w}x${h} CSS px`))
            .catch(() => undefined);
        }, 500);
      });
    }
    editorView.webContents.on('render-process-gone', () => {
      setTimeout(() => {
        if (editorView && !editorView.webContents.isDestroyed()) editorView.webContents.reload();
      }, 750);
    });
    editorView.webContents.on('will-navigate', (event, url) => {
      if (url.startsWith(base) || url.startsWith(remoteBase) || url.startsWith('https://accounts.spotify.com/')) return;
      event.preventDefault();
    });
  }
  if (!editorAttached) {
    controlWindow.contentView.addChildView(editorView);
    editorAttached = true;
  }
  applyEditorLockZoom(editorView.webContents);
  layoutEditorView();
  const safeRoute = typeof route === 'string' && route.startsWith('/') && !route.startsWith('//') ? route : null;
  const target = safeRoute
    ? `${base}${safeRoute}`
    : serviceId
      ? `${base}/services/${encodeURIComponent(serviceId)}`
      : `${base}/`;
  const current = editorView.webContents.getURL();
  if (!current.startsWith(base) || safeRoute || (serviceId && editorServiceId !== serviceId) || current === 'about:blank') {
    editorServiceId = serviceId || '';
    await editorView.webContents.loadURL(target);
  }
  editorView.webContents.focus();
  return true;
}

function closeServiceEditor() {
  if (editorView && controlWindow && !controlWindow.isDestroyed() && editorAttached) {
    try {
      controlWindow.contentView.removeChildView(editorView);
    } catch {
      // The view may already be detached.
    }
  }
  editorAttached = false;
  return true;
}

/** Folder holding the built-in backgrounds bundled with the app (or the web app's, in development). */
function builtInBackgroundsRoot() {
  const candidates = [
    path.join(__dirname, '..', 'web-dist', 'backgrounds'),
    path.join(__dirname, '..', '..', 'web', 'dist', 'backgrounds'),
    path.join(__dirname, '..', '..', 'web', 'public', 'backgrounds'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** Asset URLs for the built-in backgrounds: `builtin-<name>` → its .webm (motion) or .png (still). */
function builtInAssetUrls() {
  const root = builtInBackgroundsRoot();
  const urls = {};
  if (!root) return urls;
  for (const entry of fs.readdirSync(root)) {
    const match = /^([a-z0-9-]+)\.(webm|png)$/.exec(entry);
    if (match) urls[`builtin-${match[1]}`] = `${assetBase()}/builtin/${encodeURIComponent(entry)}`;
  }
  return urls;
}

function cachedFor(record) {
  const assetUrls = builtInAssetUrls();
  for (const media of record.payload.media || []) {
    const filename = record.files?.[media.id];
    if (!filename) continue;
    const filePath = path.join(mediaCache, media.id, filename);
    if (!existsSync(filePath)) continue;
    assetUrls[media.id] = `${assetBase()}/media/${media.id}/${encodeURIComponent(filename)}`;
  }
  const fontUrls = {};
  for (const font of record.payload.fonts || []) {
    const filename = record.fontFiles?.[font.id];
    if (!filename) continue;
    const filePath = path.join(fontsCache, font.id, filename);
    if (!existsSync(filePath)) continue;
    fontUrls[font.id] = `${assetBase()}/fonts/${font.id}/${encodeURIComponent(filename)}`;
  }
  return {
    snapshot: record.payload,
    assetUrls,
    fontUrls,
    cachedAt: record.cachedAt,
    serverUrl: record.serverUrl,
    version: record.version,
  };
}

async function readCache(serviceId) {
  const file = path.join(servicesCache, `${serviceId}.json`);
  if (!existsSync(file)) return null;
  const text = await fsp.readFile(file, 'utf8');
  return JSON.parse(text);
}

async function syncService({ serverUrl, token, serviceId }) {
  const base = normalizeServer(serverUrl);
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const sendProgress = (payload) => {
    if (controlWindow && !controlWindow.isDestroyed()) controlWindow.webContents.send('sync-progress', payload);
  };

  sendProgress({ phase: 'snapshot', message: 'Downloading service…' });
  const snapshotResponse = await fetch(`${base}/api/services/${serviceId}/snapshot`, { headers });
  if (!snapshotResponse.ok) {
    const body = await snapshotResponse.text().catch(() => '');
    throw new Error(body || `Could not load the service (${snapshotResponse.status}).`);
  }
  const json = await snapshotResponse.json();
  const snapshot = json.snapshot;
  if (!snapshot?.payload) throw new Error('The server returned an empty service snapshot.');
  const payload = snapshot.payload;
  const files = {};

  const mediaList = payload.media || [];
  const failures = [];
  for (let index = 0; index < mediaList.length; index += 1) {
    const media = mediaList[index];
    const dir = path.join(mediaCache, media.id);
    await fsp.mkdir(dir, { recursive: true });
    const destination = path.join(dir, media.filename);
    sendProgress({
      phase: 'media',
      message: `Downloading ${media.originalName}`,
      current: index + 1,
      total: mediaList.length,
    });

    if (existsSync(destination) && (!media.size || statSync(destination).size === media.size)) {
      files[media.id] = media.filename;
      continue;
    }

    const temp = `${destination}.part`;
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const mediaResponse = await fetch(`${base}/api/media/${media.id}/file`, { headers });
        if (!mediaResponse.ok || !mediaResponse.body) {
          throw new Error(`server answered ${mediaResponse.status}`);
        }
        await pipeline(Readable.fromWeb(mediaResponse.body), fs.createWriteStream(temp));
        const written = statSync(temp).size;
        if (media.size && written !== media.size) {
          throw new Error(`incomplete download (${written} of ${media.size} bytes)`);
        }
        await fsp.rename(temp, destination);
        files[media.id] = media.filename;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        await fsp.rm(temp, { force: true }).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    if (lastError) {
      failures.push({ id: media.id, name: media.originalName, error: lastError.message || String(lastError) });
      appendDiagnostic('media-download', `${media.originalName}: ${lastError.message || lastError}`);
    }
  }

  const fontFiles = {};
  const fontList = payload.fonts || [];
  for (let index = 0; index < fontList.length; index += 1) {
    const font = fontList[index];
    const dir = path.join(fontsCache, font.id);
    await fsp.mkdir(dir, { recursive: true });
    const destination = path.join(dir, font.filename);
    sendProgress({
      phase: 'media',
      message: `Downloading ${font.name} font`,
      current: index + 1,
      total: fontList.length,
    });
    if (existsSync(destination)) {
      fontFiles[font.id] = font.filename;
      continue;
    }
    const temp = `${destination}.part`;
    try {
      const fontResponse = await fetch(`${base}/api/fonts/${font.id}/file`, { headers });
      if (!fontResponse.ok || !fontResponse.body) throw new Error(`server answered ${fontResponse.status}`);
      await pipeline(Readable.fromWeb(fontResponse.body), fs.createWriteStream(temp));
      await fsp.rename(temp, destination);
      fontFiles[font.id] = font.filename;
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      failures.push({ id: font.id, name: `${font.name} font`, error: error.message || String(error) });
      appendDiagnostic('font-download', `${font.name}: ${error.message || error}`);
    }
  }

  if (failures.length > 0) {
    // Keep the previous good copy of this service when the new version is
    // incomplete; report exactly which files failed instead of "offline".
    const names = failures.map((failure) => `${failure.name} (${failure.error})`).join('; ');
    const error = new Error(`Version ${snapshot.version} could not be prepared. ${failures.length} file(s) failed: ${names}`);
    error.failures = failures;
    throw error;
  }

  const record = {
    serviceId,
    serverUrl: base,
    cachedAt: new Date().toISOString(),
    version: snapshot.version,
    payload,
    files,
    fontFiles,
  };
  await writeFileAtomic(path.join(servicesCache, `${serviceId}.json`), JSON.stringify(record));
  sendProgress({ phase: 'done', message: 'Ready for Sunday.', current: mediaList.length, total: mediaList.length });
  return cachedFor(record);
}

async function listCached() {
  ensureDirs();
  const files = await fsp.readdir(servicesCache).catch(() => []);
  const results = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const record = JSON.parse(await fsp.readFile(path.join(servicesCache, file), 'utf8'));
      if (!record?.payload?.service) continue;
      results.push({
        serviceId: record.serviceId,
        title: record.payload.service.title,
        serviceDate: record.payload.service.serviceDate,
        version: record.version,
        cachedAt: record.cachedAt,
      });
    } catch {
      // ignore corrupt cache entries
    }
  }
  return results.sort((a, b) => String(b.serviceDate).localeCompare(String(a.serviceDate)));
}

async function loadCached(serviceId) {
  const record = await readCache(serviceId);
  if (!record) throw new Error('That service is not cached on this computer.');
  return cachedFor(record);
}

async function removeCached(serviceId) {
  await fsp.rm(path.join(servicesCache, `${serviceId}.json`), { force: true });
  await pruneMediaCache().catch((error) => appendDiagnostic('prune-cache', error));
  return true;
}

/** Delete cached media/fonts that no downloaded service references any more. */
async function pruneMediaCache() {
  const keepMedia = new Set();
  const keepFonts = new Set();
  const files = await fsp.readdir(servicesCache).catch(() => []);
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const record = JSON.parse(await fsp.readFile(path.join(servicesCache, file), 'utf8'));
      for (const media of record?.payload?.media || []) keepMedia.add(String(media.id));
      for (const font of record?.payload?.fonts || []) keepFonts.add(String(font.id));
    } catch {
      // A corrupt record cannot protect anything; leave its files alone this time.
      return;
    }
  }
  for (const [root, keep] of [[mediaCache, keepMedia], [fontsCache, keepFonts]]) {
    const entries = await fsp.readdir(root).catch(() => []);
    for (const entry of entries) {
      if (!keep.has(entry)) await fsp.rm(path.join(root, entry), { recursive: true, force: true });
    }
  }
}

// ---------- sermon recordings: chunks go to disk as they arrive ----------
const activeRecordings = new Map();

function recordingsDir() {
  return path.join(app.getPath('userData'), 'recordings');
}

function ensureRecordingsDir() {
  fs.mkdirSync(recordingsDir(), { recursive: true });
}

function recordingStart() {
  ensureRecordingsDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = `sermon-${stamp}`;
  const file = path.join(recordingsDir(), `${id}.webm`);
  const stream = fs.createWriteStream(file, { flags: 'a' });
  activeRecordings.set(id, { file, stream });
  fs.writeFileSync(`${file}.pending`, JSON.stringify({ startedAt: new Date().toISOString() }));
  return { id, file };
}

function recordingChunk(id, chunk) {
  const active = activeRecordings.get(id);
  if (!active || !chunk) return false;
  active.stream.write(Buffer.from(chunk));
  return true;
}

function recordingFinish(id) {
  const active = activeRecordings.get(id);
  if (!active) return Promise.resolve(null);
  activeRecordings.delete(id);
  return new Promise((resolve) => {
    active.stream.end(() => {
      const size = existsSync(active.file) ? statSync(active.file).size : 0;
      resolve({ id, file: active.file, size });
    });
  });
}

async function recordingList() {
  ensureRecordingsDir();
  const entries = await fsp.readdir(recordingsDir()).catch(() => []);
  const pending = [];
  for (const entry of entries) {
    if (!entry.endsWith('.webm')) continue;
    const file = path.join(recordingsDir(), entry);
    if (!existsSync(`${file}.pending`)) continue;
    const id = entry.replace(/\.webm$/, '');
    if (activeRecordings.has(id)) continue;
    pending.push({ id, file, size: statSync(file).size, createdAt: statSync(file).mtime.toISOString() });
  }
  return pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function recordingUpload({ serverUrl, token, id }) {
  const file = path.join(recordingsDir(), `${String(id).replace(/[^\w.-]/g, '')}.webm`);
  if (!existsSync(file)) throw new Error('That recording is no longer on this computer.');
  if (!token) throw new Error('Sign in to upload the recording.');
  const base = normalizeServer(serverUrl);
  const bytes = await fsp.readFile(file);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/webm' }), path.basename(file));
  const response = await fetch(`${base}/api/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || `Upload failed (${response.status}).`);
  // Keep the audio file as a local backup; only the pending marker goes.
  await fsp.rm(`${file}.pending`, { force: true });
  return payload;
}

// ---- Saved sign-in -------------------------------------------------------------------
// The presenter's session token is kept on disk encrypted with the OS (Electron safeStorage:
// DPAPI on Windows), never in localStorage, and restored on launch. The renderer re-checks it
// with the server and falls back to the sign-in form only if it was revoked or expired.
function sessionFile() {
  return path.join(app.getPath('userData'), 'session.bin');
}

function readStoredSession() {
  try {
    const { safeStorage } = require('electron');
    if (!safeStorage.isEncryptionAvailable() || !existsSync(sessionFile())) return null;
    const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(sessionFile())));
    return parsed && typeof parsed.token === 'string' && typeof parsed.serverUrl === 'string' ? parsed : null;
  } catch (error) {
    appendDiagnostic('session-read', error);
    return null;
  }
}

function writeStoredSession(value) {
  try {
    const { safeStorage } = require('electron');
    if (!value) {
      fs.rmSync(sessionFile(), { force: true });
      return true;
    }
    if (!safeStorage.isEncryptionAvailable()) return false;
    const payload = { serverUrl: String(value.serverUrl || ''), token: String(value.token || ''), user: value.user ?? null };
    // Write then rename, so a crash never leaves a half-written file.
    const temp = `${sessionFile()}.tmp`;
    fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(payload)));
    fs.renameSync(temp, sessionFile());
    return true;
  } catch (error) {
    appendDiagnostic('session-write', error);
    return false;
  }
}

ipcMain.handle('session-get', () => readStoredSession());
ipcMain.handle('session-set', (_event, value) => writeStoredSession(value ?? null));

// SongSelect: embedded browser + importer (see songselect.cjs).
let songSelect = null;
function getSongSelect() {
  if (!songSelect) {
    songSelect = require('./songselect.cjs').createSongSelect({
      app,
      getControlWindow: () => controlWindow,
      readStoredSession,
      testMode: TEST_HIDDEN,
      // The Songs page in the Service Editor refreshes when songs were imported.
      onSongsChanged: () => {
        if (editorView && !editorView.webContents.isDestroyed()) editorView.webContents.send('anthem-songs-changed');
      },
    });
  }
  return songSelect;
}
ipcMain.handle('songselect-open', () => getSongSelect().open());
ipcMain.handle('songselect-close', () => getSongSelect().close());
ipcMain.handle('songselect-bounds', (_event, rect) => getSongSelect().setBounds(rect));
ipcMain.handle('songselect-navigate', (_event, action, url) => getSongSelect().navigate(action, url));
ipcMain.handle('songselect-state', () => getSongSelect().state());
ipcMain.handle('songselect-import', (_event, options) => getSongSelect().importSong(options ?? {}));
ipcMain.handle('songselect-get-key', (_event, options) => getSongSelect().getAnotherKey(options ?? {}));
ipcMain.handle('songselect-library', () => getSongSelect().library());
ipcMain.handle('songselect-diagnose', () => getSongSelect().diagnose());
ipcMain.handle('songselect-load-keys', () => getSongSelect().loadKeys());
// The Songs page in the Service Editor view asks to open the SongSelect panel (optionally for one song).
ipcMain.handle('editor-open-songselect', (event, options) => {
  if (!editorView || event.sender !== editorView.webContents) return false;
  if (!controlWindow || controlWindow.isDestroyed()) return false;
  const songId = options && typeof options.songId === 'string' ? options.songId.slice(0, 80) : undefined;
  controlWindow.webContents.send('open-songselect', { songId });
  return true;
});

ipcMain.handle('get-displays', () => {
  const primary = primaryDisplay().id;
  const control = controlDisplayId();
  return allDisplays().map((display, index) => ({
    id: display.id,
    label: display.label || `Display ${index + 1}`,
    width: display.size.width,
    height: display.size.height,
    x: display.bounds.x,
    y: display.bounds.y,
    primary: display.id === primary,
    control: String(display.id) === control,
  }));
});
ipcMain.handle('move-control-window', (_event, displayId) => moveControlTo(displayId));
ipcMain.handle('identify-displays', (_event, entries) => identifyDisplays(entries));

ipcMain.handle('open-outputs', (_event, displayIds, cleanIds, profiles, soundId) =>
  createOutputs(
    Array.isArray(displayIds) ? displayIds : [],
    Array.isArray(cleanIds) ? cleanIds : [],
    profiles,
    soundId ?? null,
  ),
);
ipcMain.handle('video-ended', (_event, mediaId) => {
  if (controlWindow && !controlWindow.isDestroyed()) controlWindow.webContents.send('video-ended', mediaId);
  return true;
});
ipcMain.handle('get-osc-config', () => ({ enabled: oscEnabled, port: oscPort, allowedHosts: oscAllowedHosts, status: oscStatus }));
ipcMain.handle('set-osc-config', (_event, config) => configureOsc(config ?? {}));
ipcMain.handle('recording-start', () => recordingStart());
ipcMain.handle('recording-chunk', (_event, id, chunk) => recordingChunk(id, chunk));
ipcMain.handle('recording-finish', (_event, id) => recordingFinish(id));
ipcMain.handle('recording-list', () => recordingList());
ipcMain.handle('recording-upload', (_event, payload) => recordingUpload(payload ?? {}));
ipcMain.handle('recording-reveal', () => {
  ensureRecordingsDir();
  return require('electron').shell.openPath(recordingsDir());
});
ipcMain.handle('open-stage', (_event, displayId, options) => createStage(displayId ?? null, options));
ipcMain.handle('send-osc', (_event, target) => sendOsc(target));
ipcMain.handle('open-service-editor', (_event, payload) => openServiceEditor(payload ?? {}));
ipcMain.handle('close-service-editor', () => closeServiceEditor());
ipcMain.handle('close-outputs', () => { closeOutputs(); return true; });
ipcMain.handle('close-stage', () => { closeStage(); return true; });
ipcMain.handle('open-preview', (_event, displayId) => createPreview(displayId ?? null));
ipcMain.handle('close-preview', () => { closePreview(); return true; });
ipcMain.handle('send-state', (_event, state) => {
  lastState = state;
  broadcastState();
  return true;
});
ipcMain.handle('get-state', () => lastState);
ipcMain.handle('get-presenter-status', () => ({
  outputs: outputWindows.length,
  stage: Boolean(stageWindow),
  preview: Boolean(previewWindow),
  // What should be open, including windows waiting for an unplugged screen to come back.
  wantedOutputs: outputDisplayIds.map(Number),
  wantedStage: desiredStageDisplayId === null ? null : Number(desiredStageDisplayId),
  wantedPreview: desiredPreviewDisplayId === null ? null : Number(desiredPreviewDisplayId),
}));
ipcMain.handle('sync-service', (_event, payload) => syncService(payload));
ipcMain.handle('list-cached', () => listCached());
ipcMain.handle('load-cached', (_event, serviceId) => loadCached(serviceId));
ipcMain.handle('remove-cached', (_event, serviceId) => removeCached(serviceId));
ipcMain.handle('get-info', () => ({
  version: app.getVersion(),
  cacheRoot,
  assetBase: assetBase(),
  oscPort,
  oscEnabled,
  webPort,
  bundledEditor: Boolean(webDistRoot()),
}));
ipcMain.handle('get-web-urls', () => ({
  stageUrl: webStageUrl,
  remoteUrl: webRemoteUrl,
  key: webKey,
}));
ipcMain.handle('get-diagnostics', () => {
  const logPath = diagnosticLogPath();
  let log = '';
  if (logPath) {
    try {
      log = fs.readFileSync(logPath, 'utf8').slice(-30000);
    } catch {
      log = '';
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    cacheRoot,
    logPath,
    log,
    displays: allDisplays(),
    outputDisplayIds,
    cleanOutputIds,
    outputProfiles,
    stageDisplayId: desiredStageDisplayId,
    audioOutputId,
    osc: { enabled: oscEnabled, port: oscPort, status: oscStatus },
    webPort,
    hasPresentationState: Boolean(lastState),
  };
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (!controlWindow) {
    app.quit();
  }
});
app.on('before-quit', () => {
  quitConfirmed = true;
  for (const [, active] of activeRecordings) {
    try {
      active.stream.end();
    } catch {
      // Ignore.
    }
  }
  closeOutputs();
  closeStage();
  if (assetServer) assetServer.close();
  if (webServer) webServer.close();
  if (editorServer) editorServer.close();
});

app.whenReady().then(async () => {
  if (!hasInstanceLock) return;
  ensureDirs();
  const savedSettings = readSettings();
  if (savedSettings.osc && typeof savedSettings.osc === 'object') {
    if (typeof savedSettings.osc.enabled === 'boolean') oscEnabled = savedSettings.osc.enabled;
    if (Number.isInteger(savedSettings.osc.port)) oscPort = savedSettings.osc.port;
    if (Array.isArray(savedSettings.osc.allowedHosts)) oscAllowedHosts = savedSettings.osc.allowedHosts;
  }
  Menu.setApplicationMenu(null);
  await startAssetServer();
  await startWebServer().catch((error) => {
    console.error('[anthem-presenter] web stage server failed to start', error);
  });
  if (oscEnabled) startOsc();
  else oscStatus = 'off';
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) =>
    callback(permission === 'midi' || permission === 'midiSysex' || permission === 'media' || permission === 'microphone'),
  );
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission) =>
      permission === 'midi' || permission === 'midiSysex' || permission === 'media' || permission === 'microphone',
  );
  const restoreAfterDisplayChange = () => {
    const available = new Set(allDisplays().map((display) => String(display.id)));
    if (outputDisplayIds.length > 0) reconcileOutputs();
    if (desiredStageDisplayId !== null) {
      const stageHealthy = stageWindow && !stageWindow.isDestroyed() && String(stageDisplayId) === String(desiredStageDisplayId);
      if (available.has(String(desiredStageDisplayId))) {
        if (!stageHealthy) createStage(desiredStageDisplayId);
      } else if (stageWindow) {
        closeStage(false);
      }
    }
    if (desiredPreviewDisplayId !== null) {
      const wantedPreview = desiredPreviewDisplayId;
      if (available.has(String(wantedPreview))) {
        if (!previewWindow || String(previewDisplayId) !== String(wantedPreview)) createPreview(wantedPreview);
      } else if (previewWindow) {
        // Its screen is gone: close it rather than let Windows drop it over the control window.
        closePreview(false);
        desiredPreviewDisplayId = wantedPreview;
      }
    }
    rescueControlWindow();
    if (controlWindow && !controlWindow.isDestroyed()) controlWindow.webContents.send('displays-changed');
  };
  screen.on('display-added', restoreAfterDisplayChange);
  screen.on('display-removed', restoreAfterDisplayChange);
  screen.on('display-metrics-changed', () => {
    if (outputDisplayIds.length > 0) reconcileOutputs();
  });
  if (TEST_HIDDEN && fakeDisplays) {
    // Hidden test mode: plug and unplug fake screens.
    ipcMain.handle('test-set-fake-displays', (_event, list) => {
      fakeDisplays = (Array.isArray(list) ? list : []).map(toFakeDisplay);
      restoreAfterDisplayChange();
      return true;
    });
    ipcMain.handle('test-window-layout', () => ({
      control: controlDisplayId(),
      outputs: outputWindows.filter((win) => !win.isDestroyed()).map((win) => ({ display: win.anthemDisplayId, bounds: win.getBounds() })),
      stage: stageWindow && !stageWindow.isDestroyed() ? { display: String(stageDisplayId), bounds: stageWindow.getBounds() } : null,
      preview: previewWindow && !previewWindow.isDestroyed() ? { display: String(previewDisplayId), bounds: previewWindow.getBounds() } : null,
      identify: identifyWindows.filter((win) => !win.isDestroyed()).map((win) => win.anthemDisplayId),
    }));
  }

  // Watchdog: if an output or stage renderer dies, rebuild it instead of
  // leaving a black projector until someone notices.
  setInterval(() => {
    if (outputDisplayIds.length > 0) {
      // Only displays that are connected count; a missing projector is not a
      // reason to touch the others.
      const available = new Set(allDisplays().map((display) => String(display.id)));
      const connectedWanted = outputDisplayIds.filter((id) => available.has(String(id)));
      const broken =
        connectedWanted.some((id) => !outputWindows.some((win) => win.anthemDisplayId === String(id))) ||
        outputWindows.some((win) => win.isDestroyed() || win.webContents.isCrashed());
      if (broken) {
        console.warn('[anthem-presenter] rebuilding missing or crashed outputs');
        reconcileOutputs();
      }
    }
    if (
      desiredStageDisplayId !== null &&
      (!stageWindow || stageWindow.isDestroyed() || stageWindow.webContents.isCrashed())
    ) {
      const available = new Set(allDisplays().map((display) => String(display.id)));
      if (available.has(String(desiredStageDisplayId))) {
        console.warn('[anthem-presenter] rebuilding unresponsive stage window');
        createStage(desiredStageDisplayId);
      }
    }
  }, 5000);

  controlWindow = new BrowserWindow({
    ...hiddenForTests(),
    ...(lockSize
      ? { width: lockSize.width, height: lockSize.height, useContentSize: true, maximizable: false }
      : { width: 1420, height: 900, minWidth: 1100, minHeight: 720 }),
    backgroundColor: '#0b0d12',
    title: 'Anthem Presenter',
    webPreferences: {
      ...hiddenWebPreferences(),
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  loadView(controlWindow, 'control');
  if (lockSize) {
    applyControlLock();
    controlWindow.on('will-resize', (event) => event.preventDefault());
    controlWindow.on('maximize', () => controlWindow?.unmaximize());
    // Zoom resets on navigation/reload; keep the locked CSS viewport.
    controlWindow.webContents.on('did-finish-load', () => {
      applyLockZoom(controlWindow?.webContents);
      setTimeout(() => {
        if (!controlWindow || controlWindow.isDestroyed()) return;
        controlWindow.webContents
          .executeJavaScript('[window.innerWidth, window.innerHeight, window.devicePixelRatio]')
          .then(([w, h, dpr]) => console.log(`[anthem-presenter] dev size lock: control viewport ${w}x${h} CSS px (devicePixelRatio ${dpr})`))
          .catch(() => undefined);
      }, 500);
    });
  }
  controlWindow.on('close', (event) => {
    if (quitConfirmed) return;
    const onAir = Boolean(lastState?.live) && !lastState?.black;
    const recording = activeRecordings.size > 0;
    if (!onAir && !recording) return;
    const reasons = [
      onAir ? 'The audience screen is live. Closing Anthem will turn the projectors off.' : '',
      recording ? 'A sermon recording is in progress. It is saved on this computer, but recording will stop.' : '',
    ].filter(Boolean);
    const choice = dialog.showMessageBoxSync(controlWindow, {
      type: 'warning',
      buttons: ['Keep presenting', 'Close Anthem'],
      defaultId: 0,
      cancelId: 0,
      title: 'Close Anthem Presenter?',
      message: 'Close Anthem Presenter?',
      detail: reasons.join('\n\n'),
    });
    if (choice !== 1) {
      event.preventDefault();
      return;
    }
    quitConfirmed = true;
  });
  controlWindow.on('resize', layoutEditorView);
  controlWindow.on('enter-full-screen', layoutEditorView);
  controlWindow.on('leave-full-screen', layoutEditorView);
  controlWindow.on('closed', () => {
    closeServiceEditor();
    if (editorView && !editorView.webContents.isDestroyed()) editorView.webContents.close();
    editorView = null;
    controlWindow = null;
    closeOutputs();
    closeStage();
    app.quit();
  });
}).catch((error) => {
  console.error('[anthem-presenter] failed to start', error);
  app.quit();
});

if (process.env.ANTHEM_TEST_HARNESS) {
  module.exports.__test = {
    startEditorServer,
    setEditor: (target, token) => {
      editorTarget = target;
      editorToken = token;
    },
    startWebServer,
    readSettings,
    getWebUrls: () => ({ webStageUrl, webRemoteUrl, webPort, webKey }),
    syncService,
    ensureDirs,
    recordingStart,
    recordingChunk,
    recordingFinish,
    recordingList,
    chooseWebDist: webDistRoot,
  };
}
