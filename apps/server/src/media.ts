import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { Media } from '@anthem/shared';
import { config } from './config.js';
import { db } from './db.js';
import { toMedia } from './mappers.js';

const queue: string[] = [];
let running = false;

export function mediaPath(media: Media): string {
  return join(config.mediaDir, media.filename);
}

export function thumbPath(media: Media): string {
  return media.thumbFilename ? join(config.mediaDir, media.thumbFilename) : mediaPath(media);
}

export function enqueueTranscode(mediaId: string): void {
  queue.push(mediaId);
  void processQueue();
}

async function processQueue(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue.shift()!;
      try {
        await transcodeVideo(id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        db.prepare("UPDATE media SET status = 'error', error = ? WHERE id = ?").run(message.slice(0, 1000), id);
        console.error('[anthem] transcode failed', id, message);
      }
    }
  } finally {
    running = false;
  }
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (error) => {
      reject(
        new Error(
          error.message.includes('ENOENT')
            ? `FFmpeg was not found. Install ffmpeg or set FFMPEG_PATH. (${error.message})`
            : error.message,
        ),
      );
    });
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim().split('\n').slice(-4).join(' ') || `Process exited with ${code}`));
    });
  });
}

interface ProbeResult {
  width: number;
  height: number;
  duration: number;
  pixelFormat: string;
  codec: string;
}

async function probe(path: string): Promise<ProbeResult> {
  try {
    const output = await run(config.ffprobePath, [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,pix_fmt,codec_name:format=duration',
      '-of',
      'json',
      path,
    ]);
    const parsed = JSON.parse(output) as {
      streams?: Array<{ width?: number; height?: number; pix_fmt?: string; codec_name?: string }>;
      format?: { duration?: string };
    };
    return {
      width: Number(parsed.streams?.[0]?.width ?? 0),
      height: Number(parsed.streams?.[0]?.height ?? 0),
      duration: Number(parsed.format?.duration ?? 0),
      pixelFormat: String(parsed.streams?.[0]?.pix_fmt ?? ''),
      codec: String(parsed.streams?.[0]?.codec_name ?? ''),
    };
  } catch {
    return { width: 0, height: 0, duration: 0, pixelFormat: '', codec: '' };
  }
}

async function transcodeVideo(mediaId: string): Promise<void> {
  const row = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Record<string, unknown> | undefined;
  if (!row) return;
  const media = toMedia(row);
  if (media.kind !== 'video') return;

  const input = mediaPath(media);
  if (!existsSync(input)) throw new Error('Uploaded video file is missing.');

  const sourceInfo = await probe(input);
  const hasAlpha = /a/i.test(sourceInfo.pixelFormat) || /argb|rgba|yuva|ayuv/i.test(sourceInfo.pixelFormat);
  let outputName = `${media.id}.${hasAlpha ? 'webm' : 'mp4'}`;
  let output = join(config.mediaDir, outputName);
  let outputMime = hasAlpha ? 'video/webm' : 'video/mp4';
  const thumbName = `${media.id}.jpg`;
  const thumb = join(config.mediaDir, thumbName);

  db.prepare("UPDATE media SET status = 'processing', error = NULL WHERE id = ?").run(media.id);

  const encode = async (alpha: boolean) => {
    await run(config.ffmpegPath, [
      '-y',
      '-i',
      input,
      '-vf',
      "scale='min(1920,iw)':-2:flags=lanczos",
      ...(alpha
        ? ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '28', '-c:a', 'libopus', '-b:a', '128k']
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']),
      output,
    ]);
  };

  try {
    await encode(hasAlpha);
  } catch (error) {
    if (!hasAlpha) throw error;
    // Not every FFmpeg build includes VP9 alpha. Fall back to a normal H.264 file.
    await rm(output, { force: true });
    outputName = `${media.id}.mp4`;
    output = join(config.mediaDir, outputName);
    outputMime = 'video/mp4';
    await encode(false);
  }

  await run(config.ffmpegPath, [
    '-y',
    '-ss',
    '0.5',
    '-i',
    output,
    '-frames:v',
    '1',
    '-vf',
    'scale=640:-2:flags=lanczos',
    '-q:v',
    '4',
    thumb,
  ]).catch(() => '');

  const info = await probe(output);
  const size = await stat(output).then((value) => value.size).catch(() => media.size);
  const alpha = hasAlpha && outputMime === 'video/webm';

  if (input !== output) await rm(input, { force: true });

  db.prepare(
    `UPDATE media SET filename = ?, mime_type = ?, size = ?, width = ?, height = ?, duration = ?,
     status = 'ready', error = NULL, thumb_filename = ?, has_alpha = ? WHERE id = ?`,
  ).run(outputName, outputMime, size, info.width, info.height, info.duration, existsSync(thumb) ? thumbName : null, alpha ? 1 : 0, media.id);
}

export async function generateImageThumbnail(mediaId: string): Promise<void> {
  const row = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Record<string, unknown> | undefined;
  if (!row) return;
  const media = toMedia(row);
  if (media.kind !== 'image') return;
  const input = mediaPath(media);
  if (!existsSync(input)) return;
  const thumbName = `${media.id}.jpg`;
  const thumb = join(config.mediaDir, thumbName);
  try {
    await run(config.ffmpegPath, [
      '-y',
      '-i',
      input,
      '-frames:v',
      '1',
      '-vf',
      "scale='min(640,iw)':-2:flags=lanczos",
      '-q:v',
      '4',
      thumb,
    ]);
    if (existsSync(thumb)) {
      db.prepare('UPDATE media SET thumb_filename = ? WHERE id = ?').run(thumbName, media.id);
    }
  } catch {
    // Image thumbnails are an optimization; keep the original if FFmpeg is unavailable.
  }
}

export async function removeMediaFiles(media: Media): Promise<void> {
  const files = [media.filename, media.thumbFilename].filter(Boolean) as string[];
  await Promise.all(files.map((file) => rm(join(config.mediaDir, basename(file)), { force: true })));
}

export function mediaStream(media: Media, range?: string): {
  stream: NodeJS.ReadableStream;
  start: number;
  end: number;
  size: number;
  partial: boolean;
} {
  const path = mediaPath(media);
  const size = existsSync(path) ? statSync(path).size : 0;
  if (!range) {
    return { stream: createReadStream(path), start: 0, end: Math.max(0, size - 1), size, partial: false };
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) {
    return { stream: createReadStream(path), start: 0, end: Math.max(0, size - 1), size, partial: false };
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return {
    stream: createReadStream(path, { start, end }),
    start,
    end,
    size,
    partial: true,
  };
}


