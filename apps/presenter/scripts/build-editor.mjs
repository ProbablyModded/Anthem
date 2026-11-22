// Builds the web app and bundles it into the presenter (web-dist) so the
// Windows app's Service Editor is the same build as the server's editor and
// works without the server hosting a built web app.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const presenter = join(here, '..');
const web = join(presenter, '..', 'web');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const result = spawnSync(npm, ['--prefix', web, 'run', 'build'], { stdio: 'inherit', shell: process.platform === 'win32' });
if (result.status !== 0) process.exit(result.status ?? 1);

const from = join(web, 'dist');
const to = join(presenter, 'web-dist');
if (!existsSync(join(from, 'index.html'))) {
  console.error('The web build did not produce dist/index.html.');
  process.exit(1);
}
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
console.log(`Bundled the web editor into ${to}`);
