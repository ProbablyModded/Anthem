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
    const moved: string[] = [];

    try {
      for (const file of [liveDb, `${liveDb}-wal`, `${liveDb}-shm`, liveMedia]) {
        if (!existsSync(file)) continue;
        renameSync(file, join(backup, file.slice(config.dataDir.length + 1)));
        moved.push(file);
      }
      renameSync(stagedDb, liveDb);
      renameSync(stagedMedia, liveMedia);
      rmSync(marker, { force: true });
      rmSync(staging, { recursive: true, force: true });
      console.log(`[anthem] restored backup. Previous data is in ${backup}`);
    } catch (error) {
      console.error('[anthem] restore failed; attempt to put the previous data back', error);
      try {
        if (!existsSync(liveDb) && existsSync(join(backup, 'anthem.db'))) {
          renameSync(join(backup, 'anthem.db'), liveDb);
        }
        if (!existsSync(liveMedia) && existsSync(join(backup, 'media'))) {
          renameSync(join(backup, 'media'), liveMedia);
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
