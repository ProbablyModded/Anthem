import { existsSync, mkdirSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // An unreadable .env should not stop the server; use the process environment.
  }
}

function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : fallback;
}

const repoRoot = resolve(import.meta.dirname, '../../..');
const configuredDataDir = env('DATA_DIR', './data');
const dataDir = isAbsolute(configuredDataDir) ? configuredDataDir : resolve(repoRoot, configuredDataDir);
const port = Number(env('PORT', '3000'));

export const config = {
  port,
  host: env('HOST', '0.0.0.0'),
  dataDir,
  mediaDir: resolve(dataDir, 'media'),
  fontsDir: resolve(dataDir, 'fonts'),
  tmpDir: resolve(dataDir, 'tmp'),
  dbPath: resolve(dataDir, 'anthem.db'),
  publicUrl: env('PUBLIC_URL', `http://localhost:${port}`),
  churchName: env('CHURCH_NAME', 'Anthem Church'),
  adminEmail: env('ANTHEM_ADMIN_EMAIL', 'admin@anthem.local').toLowerCase(),
  /** Only when set: creates the first administrator at startup. Otherwise the first visit to /setup does. */
  adminPassword: env('ANTHEM_ADMIN_PASSWORD', ''),
  ffmpegPath: env('FFMPEG_PATH', 'ffmpeg'),
  ffprobePath: env('FFPROBE_PATH', 'ffprobe'),
  maxUploadBytes: Number(env('MAX_UPLOAD_BYTES', String(2 * 1024 * 1024 * 1024))),
  webDist: resolve(import.meta.dirname, '../../web/dist'),
};

mkdirSync(config.dataDir, { recursive: true });
mkdirSync(config.mediaDir, { recursive: true });
mkdirSync(config.fontsDir, { recursive: true });
mkdirSync(config.tmpDir, { recursive: true });
