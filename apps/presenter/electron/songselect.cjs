'use strict';

/**
 * SongSelect in the presenter: an embedded browser (WebContentsView) on songselect.ccli.com with its
 * own persistent session (so the sign-in sticks), and an importer that adds the open song to the
 * Anthem library: metadata, lyrics (structured sections) and the chord / lead sheet PDFs in one key.
 *
 * - The page runs sandboxed with no preload. Anthem only reads the rendered page and clicks visible
 *   controls through executeJavaScript (see songselect-adapter.cjs); it never calls SongSelect's
 *   internal routes, never reuses download URLs, and never reads cookies, storage or credentials.
 * - Downloads are captured with the session's will-download, one at a time, paced like a person.
 * - A verification / limit / blocked page stops the import and says exactly what was not imported.
 * - Lyric text is never logged.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebContentsView, session } = require('electron');
const adapter = require('./songselect-adapter.cjs');

const REAL_ORIGIN = 'https://songselect.ccli.com';
const PARTITION = 'persist:songselect';

class StopImport extends Error {}

/**
 * The song page's details in the shape of CcliSongMeta (packages/shared/src/ccli.ts): title,
 * artist, writers, copyright holders, administrators and year. The server cleans it.
 */
function songSelectCcliMeta(meta, ccliId) {
  const split = (value) => (value || '').split(/\s*[,|\n]\s*/).map((part) => part.trim()).filter(Boolean);
  const copyrights = (meta.copyrights && meta.copyrights.length ? meta.copyrights : split(meta.copyright).filter((line) => !/^admin/i.test(line)))
    .map((line) => line.replace(/^(©|\(c\)|copyright)\s*/i, '').replace(/^(1[5-9]\d\d|20\d\d)\s*/, '').trim())
    .filter((line) => line && !/^public domain$/i.test(line));
  const year = /\b(1[5-9]\d\d|20\d\d)\b/.exec(meta.copyright || '');
  return {
    songNumber: ccliId,
    title: meta.title || '',
    artist: meta.artist || '',
    writers: split(meta.writers),
    copyrights,
    administrators: meta.administrators || [],
    copyrightYear: year ? year[1] : '',
    publicDomain: /public domain/i.test(meta.copyright || ''),
    importedFrom: 'songselect',
    importedAt: new Date().toISOString(),
  };
}

/** The song's copyright footer is one line: SongSelect's copyright and "Admin. by" lines, joined. */
const oneLine = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(' · ');

// Same rules as packages/shared/src/songSource.ts (the Electron main process can't load the TS package).
const VIEWS = { viewlyrics: 'lyrics', viewchordsheet: 'chords', viewleadsheet: 'lead' };
function parseSongSelectUrl(href, allowedOrigins) {
  let parsed;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (!allowedOrigins.includes(parsed.origin)) return null;
  const match = /^\/songs\/(\d{1,12})\/([a-z0-9-]{1,200})(?:\/(viewlyrics|viewchordsheet|viewleadsheet))?\/?$/i.exec(parsed.pathname);
  if (!match) return null;
  return { ccliId: match[1], slug: match[2].toLowerCase(), view: match[3] ? VIEWS[match[3].toLowerCase()] : 'song' };
}
function songSelectUrls(origin, page) {
  const base = `${origin}/songs/${page.ccliId}/${page.slug}`;
  return { songUrl: base, lyricsUrl: `${base}/viewlyrics`, chordsUrl: `${base}/viewchordsheet`, leadUrl: `${base}/viewleadsheet` };
}
// format: '' the file as SongSelect exported it, 'text' the chord chart saved as text.
function hasSongFile(source, resource, key, format = '') {
  return Boolean(source && Array.isArray(source.files) && source.files.some((file) => file.resource === resource && (file.format || '') === format && (resource === 'lyrics' || file.key === key)));
}

function createSongSelect({ app, getControlWindow, readStoredSession, testMode, onSongsChanged }) {
  // Test-only: a local mock SongSelect (never in packaged builds, only in hidden test mode).
  const testOrigin =
    testMode && !app.isPackaged && process.env.ANTHEM_SONGSELECT_TEST_ORIGIN
      ? new URL(process.env.ANTHEM_SONGSELECT_TEST_ORIGIN).origin
      : null;
  const songOrigins = testOrigin ? [REAL_ORIGIN, testOrigin] : [REAL_ORIGIN];
  const homeUrl = `${testOrigin ?? REAL_ORIGIN}/`;
  const paceMs = testOrigin ? Number(process.env.ANTHEM_SONGSELECT_PACE_MS || 150) : 1500;
  const waitScale = testOrigin ? 0.4 : 1;

  let view = null;
  let attached = false;
  let bounds = { x: 0, y: 0, width: 0, height: 0 };
  let busy = false;
  let pendingDownload = null;
  let lastInfo = { keys: [], currentKey: '', metaKey: '' };
  let navigationWaiters = [];

  // The SongSelect log (userData/songselect.log): steps, results and page structure when a step
  // fails. Never lyric text: only counts, keys, file names and control labels.
  const logPath = (() => {
    try {
      return path.join(app.getPath('userData'), 'songselect.log');
    } catch {
      return null;
    }
  })();
  const log = (message) => {
    console.log(`[anthem-songselect] ${message}`);
    if (!logPath) return;
    try {
      const stat = fs.existsSync(logPath) ? fs.statSync(logPath) : null;
      if (stat && stat.size > 2 * 1024 * 1024) fs.renameSync(logPath, `${logPath}.old`);
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`);
    } catch {
      // Logging must never break an import.
    }
  };
  /** Writes the current page's structure (no lyric text) to the log, for fixing selectors. */
  async function logSnapshot(reason) {
    if (!view || view.webContents.isDestroyed()) return;
    try {
      const snap = await exec(adapter.snapshot());
      log(`page structure (${reason}): ${JSON.stringify(snap)}`);
    } catch (error) {
      log(`page structure (${reason}) unavailable: ${error.message}`);
    }
  }
  const send = (channel, payload) => {
    const win = getControlWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Where the embedded browser may go: SongSelect, CCLI sign-in pages (https only), and the test mock. */
  function navigationAllowed(href) {
    try {
      const url = new URL(href);
      if (testOrigin) return url.origin === testOrigin || href === 'about:blank';
      return url.protocol === 'https:' && (url.hostname === 'ccli.com' || url.hostname.endsWith('.ccli.com'));
    } catch {
      return false;
    }
  }

  function parsePage(href) {
    return parseSongSelectUrl(href, songOrigins);
  }

  // --- downloads ------------------------------------------------------------------------------------
  const ses = session.fromPartition(PARTITION);
  ses.on('will-download', (_event, item, contents) => {
    // Only downloads Anthem asked for, from the SongSelect view; anything else is cancelled.
    if (!view || contents !== view.webContents || !pendingDownload) {
      item.cancel();
      return;
    }
    const pending = pendingDownload;
    pendingDownload = null;
    clearTimeout(pending.startTimer);
    const temp = path.join(os.tmpdir(), `anthem-songselect-${crypto.randomUUID()}`);
    item.setSavePath(temp);
    let interrupted = false;
    // An interrupted download would otherwise wait to be resumed; treat it as failed instead.
    item.on('updated', (_e, state) => {
      if (state === 'interrupted' && !interrupted) {
        interrupted = true;
        item.cancel();
      }
    });
    const limit = setTimeout(() => {
      interrupted = true;
      item.cancel();
    }, 120000);
    item.once('done', (_e, state) => {
      clearTimeout(limit);
      pending.resolve({
        state: interrupted && state !== 'completed' ? 'interrupted' : state,
        path: temp,
        filename: item.getFilename(),
        mimeType: item.getMimeType() || 'application/octet-stream',
        size: item.getReceivedBytes(),
      });
    });
  });

  /** Arms the download capture; resolves with { state: 'none' } if no download starts in time. */
  function expectDownload(startTimeoutMs) {
    return new Promise((resolve) => {
      const entry = { resolve };
      entry.startTimer = setTimeout(() => {
        if (pendingDownload === entry) pendingDownload = null;
        resolve({ state: 'none' });
      }, startTimeoutMs);
      pendingDownload = entry;
    });
  }

  // --- the view -------------------------------------------------------------------------------------
  function ensureView() {
    if (view && !view.webContents.isDestroyed()) return view;
    view = new WebContentsView({
      webPreferences: { partition: PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    view.setBackgroundColor('#ffffff');
    const contents = view.webContents;
    contents.setWindowOpenHandler(({ url }) => {
      // Pop-ups (e.g. sign-in) open in the same view when allowed; everything else is refused.
      if (navigationAllowed(url)) void contents.loadURL(url);
      return { action: 'deny' };
    });
    const guard = (event, url) => {
      if (!navigationAllowed(url)) {
        event.preventDefault();
        log('blocked a navigation outside SongSelect');
        send('songselect-state', { ...stateSnapshot(), notice: 'That page is outside SongSelect and was not opened.' });
      }
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    const onNavigated = () => {
      lastInfo = { keys: [], currentKey: '', metaKey: '' };
      send('songselect-state', stateSnapshot());
      const waiters = navigationWaiters;
      navigationWaiters = [];
      for (const waiter of waiters) waiter();
      void refreshPageInfo();
    };
    contents.on('did-navigate', onNavigated);
    contents.on('did-navigate-in-page', onNavigated);
    contents.on('page-title-updated', () => send('songselect-state', stateSnapshot()));
    return view;
  }

  function stateSnapshot() {
    const url = view && !view.webContents.isDestroyed() ? view.webContents.getURL() : '';
    const page = url ? parsePage(url) : null;
    return {
      open: attached,
      url,
      title: view && !view.webContents.isDestroyed() ? view.webContents.getTitle() : '',
      song: page,
      busy,
      keys: lastInfo.keys,
      defaultKey: lastInfo.currentKey || lastInfo.metaKey,
      canGoBack: Boolean(view && view.webContents.navigationHistory?.canGoBack()),
      canGoForward: Boolean(view && view.webContents.navigationHistory?.canGoForward()),
    };
  }

  /** After a navigation: read the song's key and (on a sheet page) the offered keys, for the dropdown. */
  /** Opens the key or Export menu, records what it shows (no lyric text), and closes it. */
  async function logMenu(which) {
    if (!view || view.webContents.isDestroyed()) return;
    try {
      const snap = await exec(adapter.snapshotMenu(which));
      log(`${which} menu: ${JSON.stringify(snap)}`);
    } catch (error) {
      log(`${which} menu unavailable: ${error.message}`);
    }
  }

  /**
   * After a navigation: the keys for the picker. A song already in the library brings its stored
   * keys; a chord or lead sheet page lists them from its key control.
   */
  async function refreshPageInfo() {
    if (!view || busy) return;
    const page = parsePage(view.webContents.getURL());
    if (!page) return;
    await sleep(400 * waitScale);
    try {
      const stored = (await api('GET', `/api/songs?ccli=${encodeURIComponent(page.ccliId)}`).catch(() => ({ songs: [] }))).songs.find((entry) => entry.source?.ccliId === page.ccliId);
      if (stored?.source?.keys?.length) lastInfo = { ...lastInfo, keys: stored.source.keys, currentKey: stored.source.defaultKey };
      if (busy) return;
      if ((page.view === 'chords' || page.view === 'lead') && !lastInfo.keys.length) {
        const keys = await exec(adapter.readKeys());
        if (keys?.found) lastInfo = { ...lastInfo, keys: keys.keys, currentKey: keys.current };
      } else if (page.view === 'chords' || page.view === 'lead') {
        const current = await exec(adapter.currentKey()).catch(() => '');
        if (current && !lastInfo.currentKey) lastInfo = { ...lastInfo, currentKey: current };
      } else if (page.view === 'song') {
        const meta = await exec(adapter.readMetadata());
        lastInfo = { ...lastInfo, metaKey: meta?.key ?? '' };
      }
    } catch {
      // Informational only.
    }
    send('songselect-state', stateSnapshot());
  }

  /** "Load keys" in the picker: open the song's chord sheet, which lists every key SongSelect offers. */
  async function loadKeys() {
    if (!view || busy) return stateSnapshot();
    const page = parsePage(view.webContents.getURL());
    if (!page) return stateSnapshot();
    const urls = songSelectUrls(new URL(view.webContents.getURL()).origin, page);
    if (page.view !== 'chords') await go(urls.chordsUrl, ['keySelector'], 'sheet').catch(() => undefined);
    const keys = await exec(adapter.readKeys()).catch(() => ({ found: false }));
    if (keys.found) lastInfo = { ...lastInfo, keys: keys.keys, currentKey: keys.current };
    else {
      log(`load keys ${page.ccliId}: key control not found`);
      await logSnapshot('load keys: key control not found');
      await logMenu('key');
    }
    send('songselect-state', stateSnapshot());
    return stateSnapshot();
  }

  function layout() {
    const win = getControlWindow();
    if (!view || !attached || !win || win.isDestroyed()) return;
    view.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    });
  }

  async function open() {
    const win = getControlWindow();
    if (!win || win.isDestroyed()) throw new Error('The presenter window is not available.');
    ensureView();
    if (!attached) {
      win.contentView.addChildView(view);
      attached = true;
    }
    layout();
    if (!view.webContents.getURL() || view.webContents.getURL() === 'about:blank') {
      await view.webContents.loadURL(homeUrl).catch(() => undefined);
    }
    send('songselect-state', stateSnapshot());
    return stateSnapshot();
  }

  function close() {
    const win = getControlWindow();
    if (view && attached && win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(view);
      } catch {
        // Already detached.
      }
    }
    attached = false;
    send('songselect-state', stateSnapshot());
    return true;
  }

  function setBounds(rect) {
    if (rect && typeof rect === 'object') bounds = { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.width) || 0, height: Number(rect.height) || 0 };
    layout();
    return true;
  }

  function navigate(action, url) {
    if (!view) return false;
    const contents = view.webContents;
    if (action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
    else if (action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
    else if (action === 'reload') contents.reload();
    else if (action === 'home') void contents.loadURL(homeUrl).catch(() => undefined);
    else if (action === 'url' && typeof url === 'string' && navigationAllowed(url)) void contents.loadURL(url).catch(() => undefined);
    return true;
  }

  // --- page helpers ---------------------------------------------------------------------------------
  // Page scripts run one at a time: two scripts opening the same menu at once would close it again.
  let pageQueue = Promise.resolve();
  const exec = (source) => {
    const run = pageQueue.then(() => view.webContents.executeJavaScript(source, true));
    pageQueue = run.catch(() => undefined);
    return run;
  };

  /** Loads a page and waits until one of the named adapter targets (or a challenge) has rendered. */
  // SongSelect first draws an empty skeleton (same blocks, no text, no toolbar) and fills it in a
  // moment later, so a page counts as loaded only once its real content (kind) is there too.
  async function go(url, waitFor, kind, timeoutMs = 20000) {
    if (!navigationAllowed(url)) throw new Error('That page is outside SongSelect.');
    await view.webContents.loadURL(url).catch(() => undefined);
    const end = Date.now() + timeoutMs * waitScale + 2000;
    let found = false;
    while (Date.now() < end) {
      const blocked = await exec(adapter.detectChallenge()).catch(() => ({ blocked: false }));
      if (blocked.blocked) throw new StopImport(`SongSelect showed a verification or limit page ("${blocked.what}")`);
      found = found || (await exec(adapter.exists(waitFor)).catch(() => false));
      if (found && (!kind || (await exec(adapter.ready(kind)).catch(() => false)))) {
        await sleep(400 * waitScale); // let the rest of the page settle
        return true;
      }
      await sleep(300);
    }
    if (found && kind) log(`page not fully drawn after ${Math.round(timeoutMs * waitScale / 1000)}s (${kind}); reading what is there`);
    return found;
  }

  async function guard() {
    const blocked = await exec(adapter.detectChallenge()).catch(() => ({ blocked: false }));
    if (blocked.blocked) throw new StopImport(`SongSelect showed a verification or limit page ("${blocked.what}")`);
  }

  /** When SongSelect asks to sign in, wait (up to 10 min) until the user is back on a song page. */
  async function waitForSongPage(progress) {
    if (parsePage(view.webContents.getURL())) return;
    progress('signin', 'waiting', 'Sign in to SongSelect in the window; the download continues afterwards.');
    const end = Date.now() + 10 * 60 * 1000;
    while (Date.now() < end) {
      await new Promise((resolve) => {
        navigationWaiters.push(resolve);
        setTimeout(resolve, 2000);
      });
      if (parsePage(view.webContents.getURL())) {
        progress('signin', 'done', 'Signed in.');
        return;
      }
    }
    throw new StopImport('Timed out waiting for the SongSelect sign-in');
  }

  // --- the Anthem server ----------------------------------------------------------------------------
  async function api(method, route, body) {
    const stored = readStoredSession();
    if (!stored?.serverUrl || !stored?.token) throw new Error('Sign in to the Anthem server first.');
    const response = await fetch(`${stored.serverUrl.replace(/\/+$/, '')}${route}`, {
      method,
      headers: { Authorization: `Bearer ${stored.token}`, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : {};
    if (!response.ok) throw new Error(data.error || `Anthem server error ${response.status}`);
    return data;
  }

  async function uploadFile(song, resource, key, download, sourceUrl) {
    const form = new FormData();
    // Fields before the file, so the server sees them first.
    form.append('resource', resource);
    form.append('key', key);
    form.append('sourceUrl', sourceUrl);
    const bytes = await fs.promises.readFile(download.path);
    form.append('file', new Blob([bytes], { type: download.mimeType }), download.filename || `${resource}.bin`);
    try {
      return await api('POST', `/api/songs/${encodeURIComponent(song.id)}/files`, form);
    } finally {
      await fs.promises.rm(download.path, { force: true }).catch(() => undefined);
    }
  }

  // --- import steps ---------------------------------------------------------------------------------
  const shared = () => ({ hasSongFile, songSelectUrls });

  /**
   * Reads the chord sheet shown (already in `key`) as a chart, chords over lyrics, and stores it on
   * the server: as data on the song and as chords-{key}.txt next to the PDF. Lyric text is never logged.
   */
  async function saveChordChart(song, key, url) {
    const sheet = await exec(adapter.readChordSheet()).catch(() => ({ found: false, chart: [] }));
    if (!sheet.found || !sheet.chart?.length) {
      log(`chords ${key}: no chord text on the page (it may be drawn as an image); no text chart saved. outline: ${await exec(adapter.chordSheetOutline()).catch(() => 'unavailable')}`);
      return { song, saved: false };
    }
    const result = await api('POST', `/api/songs/${encodeURIComponent(song.id)}/chord-charts`, { key, sourceUrl: url, sections: sheet.chart });
    const lines = sheet.chart.reduce((sum, section) => sum + section.lines.length, 0);
    log(`chords ${key}: text chart ${result.skipped ? 'already stored' : `stored (${sheet.chart.length} sections, ${lines} lines, read by ${sheet.how})`}`);
    return { song: result.song ?? song, saved: true };
  }

  /**
   * One sheet in one key: its PDF and (chord sheets, when `withText`) the chords as a text chart.
   * The import reads the text chart once, in the chosen or default key; Anthem transposes it into
   * the other keys itself, so "PDF in another key" only downloads the PDF.
   */
  async function downloadSheet({ song, resource, key, url, progress, keysSeen, withText = true }) {
    const label = resource === 'chords' ? 'Chord sheet' : 'Lead sheet';
    // What this key still needs: the PDF, and (chord sheets) the text chart. Stored ones are skipped.
    const needs = () => ({ pdf: !shared().hasSongFile(song.source, resource, key), text: withText && resource === 'chords' && !shared().hasSongFile(song.source, 'chords', key, 'text') });
    if (!needs().pdf && !needs().text) {
      progress(resource, 'skipped', `${label} in ${key} is already in the library.`);
      return { song, status: 'skipped' };
    }
    const buttons = resource === 'chords' ? 'chordSheetDownloadButton' : 'leadSheetDownloadButton';
    const ready = await go(url, ['keySelector', buttons, 'exportMenu'], 'sheet');
    if (!parsePage(view.webContents.getURL())) {
      await waitForSongPage(progress);
      await go(url, ['keySelector', buttons, 'exportMenu'], 'sheet');
    }
    if (!ready && !(await exec(adapter.exists(['keySelector', buttons, 'exportMenu'])).catch(() => false))) {
      progress(resource, 'missing', `SongSelect has no ${label.toLowerCase()} for this song.`);
      return { song, status: 'missing' };
    }
    const keys = await exec(adapter.readKeys());
    log(`${resource}: key control ${keys.found ? `found, ${keys.keys.length} keys, current ${keys.current || '?'}` : 'NOT found'}`);
    if (!keys.found) await logMenu('key');
    if (keys.found && keysSeen) await keysSeen(keys.keys, keys.current);
    if (keys.found) {
      // Match the way SongSelect spells it ("Bb (Default)", "B♭", "A#"), and keep its spelling.
      const offered = adapter.matchKey(key, keys.keys);
      if (!offered) {
        log(`${resource}: no match for key "${key}" among the offered labels: ${(keys.labels || keys.keys).map((entry) => JSON.stringify(entry)).join(', ')}`);
        progress(resource, 'failed', `${label}: SongSelect doesn't offer the key ${key}.`);
        return { song, status: 'failed' };
      }
      if (offered !== key) {
        log(`${resource}: key "${key}" is "${offered}" on SongSelect`);
        key = offered;
        if (!needs().pdf && !needs().text) {
          progress(resource, 'skipped', `${label} in ${key} is already in the library.`);
          return { song, status: 'skipped' };
        }
      }
    }
    const currentNow = keys.found ? keys.current : await exec(adapter.currentKey()).catch(() => '');
    if (!adapter.sameKey(currentNow, key)) {
      const picked = await exec(adapter.selectKey(key));
      if (!picked.ok) {
        await logMenu('key');
        progress(resource, 'failed', `${label}: couldn't pick ${key} in the key selector.`);
        return { song, status: 'failed' };
      }
      const end = Date.now() + 10000 * waitScale + 1000;
      let current = '';
      while (Date.now() < end) {
        await sleep(200);
        await guard();
        current = await exec(adapter.currentKey()).catch(() => '');
        if (adapter.sameKey(current, key)) break;
      }
      if (!adapter.sameKey(current, key)) {
        progress(resource, 'failed', `${label}: the page didn't switch to ${key}.`);
        return { song, status: 'failed' };
      }
      await sleep(400 * waitScale);
    }
    let textNote = '';
    let textSaved = false;
    if (needs().text) {
      const chart = await saveChordChart(song, key, url);
      song = chart.song;
      textSaved = chart.saved;
      textNote = chart.saved ? ' with its chords as a text chart' : '; no chord text on the page, so no text chart';
    }
    if (!needs().pdf) {
      progress(resource, textSaved ? 'done' : 'skipped', textSaved ? `Chord chart text in ${key} added (the PDF was already in the library).` : `${label} in ${key} is already in the library${textNote}.`);
      return { song, status: textSaved ? 'done' : 'skipped' };
    }
    progress(resource, 'running', `Downloading the ${label.toLowerCase()} in ${key}…`);
    const waiting = expectDownload(15000 * waitScale + 2000);
    const clicked = await exec(adapter.clickDownload(buttons));
    if (!clicked.ok) {
      if (pendingDownload) pendingDownload = null;
      await guard();
      await logMenu('export');
      progress(resource, clicked.reason === 'no-download-button' ? 'missing' : 'failed', `${label}: ${clicked.reason === 'no-download-button' ? 'no PDF download on this page' : 'the download button is disabled'}.`);
      return { song, status: clicked.reason === 'no-download-button' ? 'missing' : 'failed' };
    }
    const download = await waiting;
    if (download.state !== 'completed') {
      if (download.path) await fs.promises.rm(download.path, { force: true }).catch(() => undefined);
      await guard();
      if (download.state === 'none') await logMenu('export');
      progress(resource, 'failed', `${label} in ${key}: the download ${download.state === 'none' ? "didn't start" : `was ${download.state}`}.`);
      return { song, status: 'failed' };
    }
    const result = await uploadFile(song, resource, key, download, url);
    log(`${resource} ${key}: stored ${download.size} bytes`);
    progress(resource, 'done', `${label} in ${key} added${textNote}.`);
    await sleep(paceMs);
    return { song: result.song, status: 'done' };
  }

  async function importSong({ key } = {}) {
    if (busy) throw new Error('An import is already running.');
    if (!view) throw new Error('Open SongSelect first.');
    const startUrl = view.webContents.getURL();
    const page = parsePage(startUrl);
    if (!page) throw new Error('Open a song on SongSelect first.');
    busy = true;
    send('songselect-state', stateSnapshot());
    const results = [];
    const progress = (part, status, message) => {
      log(`${part} ${status}: ${message}`);
      if (status === 'failed' || status === 'missing') void logSnapshot(`${part} ${status}`);
      results.push({ part, status, message });
      send('songselect-progress', { part, status, message });
    };
    const origin = new URL(startUrl).origin;
    const urls = shared().songSelectUrls(origin, page);
    let song = null;
    const remaining = new Set(['lyrics', 'chords', 'lead']);
    try {
      progress('lyrics', 'running', 'Reading the song…');
      log(`import ${page.ccliId}: start (key ${key || 'default'})`);
      await go(urls.songUrl, ['title'], 'song');
      // SongSelect fills in some details (copyrights, administrators) after the page appears.
      let meta = await exec(adapter.readMetadata());
      for (let tries = 0; meta.loading && tries < 16; tries += 1) {
        await sleep(400 * waitScale);
        meta = await exec(adapter.readMetadata());
      }
      log(`import ${page.ccliId}: metadata title=${meta.title ? 'yes' : 'NO'} writers=${meta.writers ? 'yes' : 'NO'} copyright=${meta.copyright ? 'yes' : 'NO'} key=${meta.key || '-'} ccli=${meta.ccliNumber || '-'}`);
      if (!meta.title || !meta.copyright) await logSnapshot('song page metadata incomplete');
      if (meta.ccliNumber && meta.ccliNumber !== page.ccliId) throw new Error('The page shows a different CCLI number than its address.');
      await go(urls.lyricsUrl, ['lyricsContainer'], 'lyrics');
      const lyrics = await exec(adapter.readLyrics());
      log(`import ${page.ccliId}: lyrics ${lyrics.sections.length} sections (${lyrics.how || 'none'})`);
      if (!lyrics.sections.length) await logSnapshot('lyrics page: no sections found');
      log(`song ${page.ccliId}: ${lyrics.sections.length} lyric sections read`);
      const sourceBase = {
        provider: 'songselect',
        ccliId: page.ccliId,
        ...urls,
        keys: lastInfo.keys,
        defaultKey: meta.key || '',
        attribution: [meta.copyright, `CCLI Song # ${page.ccliId}`].filter(Boolean).join('\n'),
      };
      // CCLI's own details for the song (kept for CCLI reporting and the copyright footer).
      const ccliMeta = songSelectCcliMeta(meta, page.ccliId);
      const existing = (await api('GET', `/api/songs?ccli=${encodeURIComponent(page.ccliId)}`)).songs.find((entry) => entry.source?.ccliId === page.ccliId) ?? null;
      if (existing) {
        // Fill in what an earlier, incomplete import left empty; never overwrite edits.
        const fill = {};
        if (!existing.sections.length && lyrics.sections.length) fill.sections = lyrics.sections.map((section) => ({ label: section.label, text: section.text, chords: '' }));
        if (meta.title && (!existing.title || existing.title === page.slug.replace(/-/g, ' '))) fill.title = meta.title;
        if (!existing.author && (meta.writers || meta.artist)) fill.author = meta.writers || meta.artist;
        if (!existing.copyright && meta.copyright) fill.copyright = oneLine(meta.copyright);
        if (!existing.songKey && meta.key) fill.songKey = meta.key;
        song = (
          await api('PATCH', `/api/songs/${encodeURIComponent(existing.id)}`, {
            ...fill,
            ...(!existing.ccli ? { ccli: page.ccliId } : {}),
            ccliMeta,
            fillCcliMeta: true,
            source: { ...existing.source, ...sourceBase, keys: existing.source.keys.length ? existing.source.keys : sourceBase.keys },
          })
        ).song;
        progress(
          'lyrics',
          fill.sections ? 'done' : 'skipped',
          fill.sections ? `Lyrics added (${lyrics.sections.length} sections) to the song already in the library.` : 'This song is already in the library; adding what is missing.',
        );
      } else {
        if (!lyrics.found || lyrics.sections.length === 0) progress('lyrics', 'missing', 'No lyrics were found on the page.');
        song = (
          await api('POST', '/api/songs', {
            title: meta.title || page.slug.replace(/-/g, ' '),
            author: meta.writers || meta.artist || '',
            ccli: page.ccliId,
            copyright: oneLine(meta.copyright || ''),
            songKey: meta.key || '',
            sections: lyrics.sections.map((section) => ({ label: section.label, text: section.text, chords: '' })),
            source: sourceBase,
            ccliMeta,
          })
        ).song;
        progress('lyrics', 'done', `Lyrics added (${lyrics.sections.length} sections).`);
      }
      // The lyrics page's own download, when it offers one.
      if (!shared().hasSongFile(song.source, 'lyrics', '') && (await exec(adapter.exists(['lyricsDownloadButton', 'exportMenu'])).catch(() => false))) {
        const waiting = expectDownload(8000 * waitScale + 1000);
        const clicked = await exec(adapter.clickDownload('lyricsDownloadButton'));
        const download = clicked.ok ? await waiting : { state: 'none' };
        if (!clicked.ok && pendingDownload) pendingDownload = null;
        if (download.state === 'completed') {
          song = (await uploadFile(song, 'lyrics', '', download, urls.lyricsUrl)).song;
          progress('lyrics', 'done', 'Lyrics file saved.');
          await sleep(paceMs);
        } else {
          if (download.path) await fs.promises.rm(download.path, { force: true }).catch(() => undefined);
          await guard();
          progress('lyrics', 'info', 'The lyrics page offered no file to download.');
        }
      }
      remaining.delete('lyrics');

      // Keys: read them from the chord sheet's key selector; the target is the picked key or the default.
      let keys = song.source?.keys ?? [];
      let defaultKey = meta.key || song.source?.defaultKey || '';
      const keysSeen = async (list, current) => {
        if (list.length && (!keys.length || current)) {
          keys = list;
          if (!song.source?.keys?.length || !song.source.defaultKey) {
            defaultKey = defaultKey || current;
            // The song's key in Anthem is SongSelect's default key, when the song has none yet.
            const songKey = song.songKey ? {} : { songKey: song.source?.defaultKey || current || defaultKey };
            song = (await api('PATCH', `/api/songs/${encodeURIComponent(song.id)}`, { ...songKey, source: { ...song.source, keys: list, defaultKey: song.source?.defaultKey || current || defaultKey } })).song;
          }
        }
      };
      // The chord sheet in its default key: the offered keys, and the chords as text (Anthem
      // transposes those itself; SongSelect's export is only used for the PDFs).
      await go(urls.chordsUrl, ['keySelector', 'chordSheet', 'exportMenu'], 'sheet');
      await guard();
      const found = await exec(adapter.readKeys());
      const currentOnPage = found.found ? found.current : await exec(adapter.currentKey()).catch(() => '');
      log(`import ${page.ccliId}: key control ${found.found ? `found, ${found.keys.length} keys` : 'NOT found'}, current ${currentOnPage || '?'}`);
      if (found.found) await keysSeen(found.keys, found.defaultKey || found.current);
      else {
        await logSnapshot('chord sheet: key control not found');
        await logMenu('key');
      }
      defaultKey = defaultKey || song.source?.defaultKey || found.defaultKey || currentOnPage;
      const sheet = await exec(adapter.readChordSheet()).catch(() => ({ found: false, sections: [] }));
      log(`import ${page.ccliId}: chord text ${sheet.sections.length} sections${sheet.how ? ` (${sheet.how})` : ''}`);
      if (!sheet.found) log(`chord sheet outline: ${await exec(adapter.chordSheetOutline()).catch((error) => `unavailable (${error.message})`)}`);
      // The key the chord text was read in: whatever the sheet shows now (SongSelect may remember a
      // key picked earlier), else the default. Section chords are kept in the song's own key, so they
      // are only filled in when that is the key they were read in.
      const readKey = currentOnPage || defaultKey;
      const songKeyMatches = !song.songKey || !readKey || adapter.sameKey(song.songKey, readKey);
      if (sheet.found && !songKeyMatches) log(`import ${page.ccliId}: chords read in ${readKey}, song is in ${song.songKey}; section chords left as they are`);
      if (sheet.found && songKeyMatches && song.sections.length && !song.sections.some((section) => section.chords)) {
        // Match by section label (in order); the chords stay in the key they were read in.
        const pool = sheet.sections.map((entry) => ({ ...entry, used: false }));
        const sections = song.sections.map((section) => {
          const match = pool.find((entry) => !entry.used && entry.label.toLowerCase() === section.label.toLowerCase());
          if (!match) return section;
          match.used = true;
          return { ...section, chords: match.chords };
        });
        if (sections.some((section) => section.chords)) {
          song = (await api('PATCH', `/api/songs/${encodeURIComponent(song.id)}`, { sections, ...(song.songKey ? {} : { songKey: readKey }) })).song;
          progress('lyrics', 'done', `Chords added as text in ${readKey || 'the default key'}; Anthem shows them in all 12 keys.`);
        }
      }
      const target = key || currentOnPage || defaultKey;
      if (!target) throw new Error("Couldn't tell which key to download (no key control or song key on the page).");
      for (const resource of ['chords', 'lead']) {
        const outcome = await downloadSheet({ song, resource, key: target, url: resource === 'chords' ? urls.chordsUrl : urls.leadUrl, progress, keysSeen });
        song = outcome.song;
        remaining.delete(resource);
      }
    } catch (error) {
      const stopped = error instanceof StopImport;
      for (const part of remaining) progress(part, stopped ? 'stopped' : 'failed', `${stopped ? 'Stopped' : 'Failed'}: ${error.message}. Not imported.`);
      log(`import stopped: ${stopped ? 'challenge or limit page' : error.message}`);
    } finally {
      busy = false;
      send('songselect-state', stateSnapshot());
      void refreshPageInfo();
      if (song && onSongsChanged) onSongsChanged();
    }
    return { song, results };
  }

  /**
   * "PDF in another key…" (optional): the chord and/or lead sheet PDF in one more key, through the
   * stored page URLs. Anthem already shows the chords in every key without it.
   */
  async function getAnotherKey({ songId, key, resources }) {
    if (busy) throw new Error('An import is already running.');
    await open();
    const song0 = (await api('GET', `/api/songs/${encodeURIComponent(songId)}`)).song;
    if (!song0?.source) throw new Error('This song was not imported from SongSelect.');
    const wanted = (Array.isArray(resources) ? resources : ['chords', 'lead']).filter((entry) => entry === 'chords' || entry === 'lead');
    if (song0.source.keys.length && !song0.source.keys.includes(key)) throw new Error(`SongSelect doesn't list the key ${key} for this song.`);
    busy = true;
    send('songselect-state', stateSnapshot());
    const results = [];
    const progress = (part, status, message) => {
      log(`${part} ${status}: ${message}`);
      if (status === 'failed' || status === 'missing') void logSnapshot(`${part} ${status}`);
      results.push({ part, status, message });
      send('songselect-progress', { part, status, message });
    };
    let song = song0;
    const remaining = new Set(wanted);
    try {
      for (const resource of wanted) {
        const url = resource === 'chords' ? song.source.chordsUrl : song.source.leadUrl;
        if (!url || !parsePage(url)) throw new Error('The stored SongSelect page address is not valid.');
        // A text chart is only read when the song has none yet (Anthem transposes the one it has).
        const hasChart = Array.isArray(song.source.chordCharts) && song.source.chordCharts.length > 0;
        const outcome = await downloadSheet({ song, resource, key, url, progress, withText: !hasChart });
        song = outcome.song;
        remaining.delete(resource);
      }
    } catch (error) {
      const stopped = error instanceof StopImport;
      for (const part of remaining) progress(part, stopped ? 'stopped' : 'failed', `${stopped ? 'Stopped' : 'Failed'}: ${error.message}. Not imported.`);
    } finally {
      busy = false;
      send('songselect-state', stateSnapshot());
      void refreshPageInfo();
      if (song && onSongsChanged) onSongsChanged();
    }
    return { song, results };
  }

  /** "Diagnose page": records the open page's structure (no lyric text) in the SongSelect log. */
  async function diagnose() {
    await logSnapshot('Diagnose page');
    // The key and Export menus' contents (opened and closed again; nothing is downloaded).
    const page = view ? parsePage(view.webContents.getURL()) : null;
    if (page && (page.view === 'chords' || page.view === 'lead')) await logMenu('key');
    if (page && page.view !== 'song') await logMenu('export');
    return { logPath };
  }

  async function library() {
    const songs = (await api('GET', '/api/songs')).songs.filter((song) => song.source?.provider === 'songselect');
    return songs;
  }

  return { open, close, setBounds, navigate, importSong, getAnotherKey, library, diagnose, loadKeys, state: stateSnapshot, layout };
}

module.exports = {
  songSelectCcliMeta, createSongSelect, parseSongSelectUrl, songSelectUrls, hasSongFile };
