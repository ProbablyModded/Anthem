#!/usr/bin/env node
/**
 * Prepares apps/server-windows/stage: everything the Windows server installer ships next to
 * the tray app, laid out like the repository so the server runs unchanged:
 *
 *   stage/node/node.exe            the Node.js runtime this build ran on (Node 24+)
 *   stage/package.json, tsconfig.base.json
 *   stage/packages/shared          shared code (TypeScript, run with tsx like `npm start`)
 *   stage/apps/server              the server
 *   stage/apps/web/dist            the built web app, incl. built-in backgrounds and TV copies
 *   stage/node_modules             production dependencies + tsx
 *
 * Run from a full checkout with root dependencies installed (`npm ci`).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const host = join(here, '..');
const root = join(host, '..', '..');
const stage = join(host, 'stage');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(command, args, options = {}) {
  console.log(`[stage] ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32', ...options });
  if (result.status !== 0) {
    console.error(`[stage] failed: ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

const [major] = process.versions.node.split('.').map(Number);
if (major < 24) {
  console.error(`[stage] Node 24 or newer is needed (the server uses node:sqlite); this is ${process.version}.`);
  process.exit(1);
}

// 1. Build the web app, with the Android TV copies of the built-in backgrounds.
run(npm, ['--prefix', join(root, 'apps', 'web'), 'run', 'build'], { env: { ...process.env, ANTHEM_REQUIRE_TV_BACKGROUNDS: '1' } });

// 2. Lay out the server like the repository.
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const file of ['package.json', 'package-lock.json', 'tsconfig.base.json', 'LICENSE']) {
  if (existsSync(join(root, file))) cpSync(join(root, file), join(stage, file));
}
cpSync(join(root, 'packages', 'shared'), join(stage, 'packages', 'shared'), {
  recursive: true,
  filter: (source) => !source.includes('node_modules') && !source.endsWith('.test.ts'),
});
cpSync(join(root, 'apps', 'server'), join(stage, 'apps', 'server'), {
  recursive: true,
  filter: (source) => !source.includes('node_modules') && !source.endsWith('.test.ts'),
});
cpSync(join(root, 'apps', 'web', 'dist'), join(stage, 'apps', 'web', 'dist'), { recursive: true });

// 3. Production dependencies, plus tsx (the server runs from TypeScript, as `npm start` does).
const rootPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const tsxVersion = rootPackage.devDependencies?.tsx ?? '^4';
run(npm, ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: stage, env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: '1' } });
run(npm, ['install', `tsx@${tsxVersion}`, '--no-save', '--no-audit', '--no-fund'], { cwd: stage });

// 4. The Node.js runtime.
mkdirSync(join(stage, 'node'), { recursive: true });
cpSync(process.execPath, join(stage, 'node', process.platform === 'win32' ? 'node.exe' : 'node'));
writeFileSync(join(stage, 'node', 'VERSION.txt'), `${process.version}\n`);

console.log(`[stage] ready: ${stage}`);
