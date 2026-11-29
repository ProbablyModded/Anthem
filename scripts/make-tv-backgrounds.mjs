#!/usr/bin/env node
/**
 * Makes the Android TV copies of the built-in motion backgrounds.
 *
 * The built-in loops ship as 4K VP9 WebM (apps/web/public/backgrounds/*.webm). Android TV
 * boxes don't all decode 4K VP9, so the TV signage page plays 4K H.264 copies from
 * backgrounds/tv/. Those copies are 130–200 MB each (too big for git), so they are made here
 * at build time from the WebMs, at the same high quality (no scaling, CRF 14).
 *
 * ffmpeg: FFMPEG_PATH, else the `ffmpeg-static` package if installed, else `ffmpeg` on PATH.
 * Skips copies that are already newer than their WebM. Set ANTHEM_SKIP_TV_BACKGROUNDS=1 to
 * skip entirely (the presenter build does: it never plays them).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'apps', 'web', 'public', 'backgrounds');
const target = join(source, 'tv');

if (process.env.ANTHEM_SKIP_TV_BACKGROUNDS === '1') {
  console.log('[tv-backgrounds] skipped (ANTHEM_SKIP_TV_BACKGROUNDS=1)');
  process.exit(0);
}

function findFfmpeg() {
  if (process.env.FFMPEG_PATH && existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  try {
    const require = createRequire(import.meta.url);
    const staticPath = require('ffmpeg-static');
    if (staticPath && existsSync(staticPath)) return staticPath;
  } catch {
    // Not installed: fall back to PATH.
  }
  return 'ffmpeg';
}

const ffmpeg = findFfmpeg();
const probe = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8' });
if (probe.status !== 0) {
  console.warn('[tv-backgrounds] ffmpeg was not found, so the Android TV copies were not made.');
  console.warn('[tv-backgrounds] Install ffmpeg (or set FFMPEG_PATH) and run: node scripts/make-tv-backgrounds.mjs');
  process.exit(process.env.ANTHEM_REQUIRE_TV_BACKGROUNDS === '1' ? 1 : 0);
}

mkdirSync(target, { recursive: true });
const loops = readdirSync(source).filter((name) => name.endsWith('.webm'));
let made = 0;
for (const name of loops) {
  const input = join(source, name);
  const output = join(target, name.replace(/\.webm$/, '.mp4'));
  if (existsSync(output) && statSync(output).mtimeMs >= statSync(input).mtimeMs && statSync(output).size > 0) continue;
  const partial = `${output}.part.mp4`;
  console.log(`[tv-backgrounds] ${name} → tv/${name.replace(/\.webm$/, '.mp4')} (4K H.264, this takes a minute or two)`);
  const result = spawnSync(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', partial],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) {
    rmSync(partial, { force: true });
    console.error(`[tv-backgrounds] ffmpeg failed for ${name}`);
    process.exit(1);
  }
  renameSync(partial, output);
  made += 1;
}
console.log(`[tv-backgrounds] ${made} made, ${loops.length - made} already up to date.`);
