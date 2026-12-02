'use strict';

/**
 * The presenter main process's decisions, kept free of Electron so they can be unit tested
 * (presenter-core.test.cjs): which output windows to keep, move, rebuild or create when screens
 * change, where the operator window goes when a projector covers it, what the offline cache holds
 * and may delete, which sermon recordings still need uploading, and the OSC packets sent to
 * lighting consoles. main.cjs does the Electron side.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

// ---------- Screens and output windows ----------

const sameBounds = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Brings output windows in line with the wanted screens without touching windows that are
 * already right: unplugging one projector must never reload or blank the other one.
 *
 * - displays: [{ id, bounds }] currently connected
 * - wantedIds: screen ids the operator picked for audience outputs (in order)
 * - windows: [{ displayId, key, healthy, bounds }] the open output windows
 * - keyFor(displayId): the window settings key for a screen (clean feed, profile, sound…);
 *   a window whose key changed is rebuilt
 *
 * Returns { close: [window indexes], move: [{ index, bounds }], create: [display] }.
 */
function planOutputs({ displays, wantedIds, windows, keyFor }) {
  const byId = new Map(displays.map((display) => [String(display.id), display]));
  const wanted = [...new Set(wantedIds.map(String))].map((id) => byId.get(id)).filter(Boolean);
  const wantedSet = new Set(wanted.map((display) => String(display.id)));
  const close = [];
  const move = [];
  const kept = new Set();
  windows.forEach((win, index) => {
    const id = String(win.displayId);
    if (!win.healthy || !wantedSet.has(id) || win.key !== keyFor(id) || kept.has(id)) {
      close.push(index);
      return;
    }
    kept.add(id);
    const display = byId.get(id);
    if (display && win.bounds && !sameBounds(win.bounds, display.bounds)) move.push({ index, bounds: display.bounds });
  });
  const create = wanted.filter((display) => !kept.has(String(display.id)));
  return { close, move, create };
}

/** The screen holding most of a window (like screen.getDisplayMatching), or `fallback`. */
function displayForBounds(bounds, displays, fallback) {
  let best = fallback ?? displays[0] ?? null;
  let bestArea = -1;
  for (const display of displays) {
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

/**
 * Where the operator window should go when it ended up under an audience output, stage or
 * fullscreen preview (after a screen was unplugged): Windows' main screen if free, else the first
 * free one. Null when it is fine where it is, or no screen is free.
 */
function rescueDisplay({ currentId, occupiedIds, displays, primary }) {
  if (currentId === null || currentId === undefined) return null;
  const occupied = new Set([...occupiedIds].map(String));
  if (!occupied.has(String(currentId))) return null;
  return [primary, ...displays].find((display) => display && !occupied.has(String(display.id))) ?? null;
}

// ---------- Offline cache ----------

/**
 * Asset and font URLs for a cached service: only files that are really on disk, so a missing file
 * shows as missing instead of a broken link.
 */
function cachedAssetUrls(record, { mediaDir, fontsDir, base, exists = fs.existsSync }) {
  const assetUrls = {};
  for (const media of record?.payload?.media || []) {
    const filename = record.files?.[media.id];
    if (!filename || !exists(path.join(mediaDir, media.id, filename))) continue;
    assetUrls[media.id] = `${base}/media/${media.id}/${encodeURIComponent(filename)}`;
  }
  const fontUrls = {};
  for (const font of record?.payload?.fonts || []) {
    const filename = record.fontFiles?.[font.id];
    if (!filename || !exists(path.join(fontsDir, font.id, filename))) continue;
    fontUrls[font.id] = `${base}/fonts/${font.id}/${encodeURIComponent(filename)}`;
  }
  return { assetUrls, fontUrls };
}

/**
 * Cache folders no downloaded service needs any more. `records` are the parsed service files;
 * a null entry (an unreadable file) protects everything, since it can't say what it uses.
 */
function unusedCacheEntries(records, mediaEntries, fontEntries) {
  if (records.some((record) => record === null)) return { media: [], fonts: [] };
  const keepMedia = new Set();
  const keepFonts = new Set();
  for (const record of records) {
    for (const media of record?.payload?.media || []) keepMedia.add(String(media.id));
    for (const font of record?.payload?.fonts || []) keepFonts.add(String(font.id));
  }
  return {
    media: mediaEntries.filter((entry) => !keepMedia.has(entry)),
    fonts: fontEntries.filter((entry) => !keepFonts.has(entry)),
  };
}

/** Writes a file so a crash or power cut leaves either the old file or the new one, never half. */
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

// ---------- Sermon recordings ----------

/** A recording id safe to use as a file name (no paths). */
function recordingFileName(id) {
  return `${String(id).replace(/[^\w.-]/g, '').replace(/^\.+/, '') || 'recording'}.webm`;
}

/**
 * Recordings still waiting to be uploaded: .webm files with a .pending marker that aren't being
 * recorded right now. `entries` are the folder's file names.
 */
function pendingRecordings(entries, activeIds = new Set()) {
  const names = new Set(entries);
  return entries
    .filter((entry) => entry.endsWith('.webm') && names.has(`${entry}.pending`))
    .map((entry) => entry.replace(/\.webm$/, ''))
    .filter((id) => !activeIds.has(id));
}

// ---------- OSC ----------

function padOsc(value) {
  const bytes = Buffer.from(value, 'utf8');
  const padded = Buffer.alloc(bytes.length + (4 - (bytes.length % 4)));
  bytes.copy(padded);
  return padded;
}

/** An OSC 1.0 message: address, type tags and int / float / string arguments. */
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

/** The address of an incoming OSC message, lowercased (the listener maps it to a command). */
function oscAddress(packet) {
  let end = packet.indexOf(0);
  if (end < 0) end = packet.length;
  return packet.subarray(0, end).toString('utf8').trim().toLowerCase();
}

module.exports = {
  planOutputs,
  displayForBounds,
  rescueDisplay,
  cachedAssetUrls,
  unusedCacheEntries,
  writeFileAtomicSync,
  writeFileAtomic,
  recordingFileName,
  pendingRecordings,
  padOsc,
  encodeOsc,
  oscAddress,
};
