import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

const marker = join(config.dataDir, 'restore-pending.json');

if (existsSync(marker)) {
  try {
    const pending = JSON.parse(readFileSync(marker, 'utf8')) as { stagingDir?: string };
    const staging = pending.stagingDir ?? '';
    const stagedDb = join(staging, 'anthem.db');
    const stagedMedia = join(staging, 'media');
    const restoreRoot = join(config.dataDir, 'restore');
    if (!staging.startsWith(restoreRoot) || !existsSync(stagedDb) || !existsSync(stagedMedia)) {
      throw new Error('The pending restore bundle is missing or invalid.');
    }

    const backup = join(config.dataDir, `restore-backup-${Date.now()}`);
    mkdirSync(backup, { recursive: true });
    const liveDb = join(config.dataDir, 'anthem.db');
    const liveMedia = join(config.dataDir, 'media');
    // Fonts and SongSelect files come back too when the backup has them (older backups don't:
    // then the current folders stay as they are).
    const optional = ['fonts', 'song-files'].filter((name) => existsSync(join(staging, name)));
    const moved: string[] = [];

    try {
      for (const file of [liveDb, `${liveDb}-wal`, `${liveDb}-shm`, liveMedia, ...optional.map((name) => join(config.dataDir, name))]) {
        if (!existsSync(file)) continue;
        renameSync(file, join(backup, file.slice(config.dataDir.length + 1)));
        moved.push(file);
      }
      renameSync(stagedDb, liveDb);
      renameSync(stagedMedia, liveMedia);
      for (const name of optional) renameSync(join(staging, name), join(config.dataDir, name));
      rmSync(marker, { force: true });
      rmSync(staging, { recursive: true, force: true });
      console.log(`[anthem] restored backup. Previous data is in ${backup}`);
    } catch (error) {
      console.error('[anthem] restore failed; attempt to put the previous data back', error);
      try {
        if (!existsSync(liveDb) && existsSync(join(backup, 'anthem.db'))) {
          renameSync(join(backup, 'anthem.db'), liveDb);
        }
        for (const name of ['media', ...optional]) {
          const live = join(config.dataDir, name);
          if (!existsSync(live) && existsSync(join(backup, name))) renameSync(join(backup, name), live);
        }
      } catch (rollbackError) {
        console.error('[anthem] restore rollback failed too', rollbackError);
      }
      throw error;
    }
  } catch (error) {
    console.error('[anthem] could not apply the pending restore', error);
    throw error;
  }
}
