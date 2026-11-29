import { spawn, spawnSync } from 'node:child_process';

/**
 * Stops a child and everything it started. On Windows the child is a shell/npx wrapper, and a plain
 * kill() leaves the real Vite process running (holding the port), so kill the whole tree.
 */
function killTree(child) {
  if (!child || child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill();
  }
}

const port = 5174;
const vite = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', '--port', String(port), '--strictPort'],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  },
);

let electron;
let ready = false;
let startupBuffer = '';

function startElectron() {
  if (electron) return;
  electron = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['electron', '.'],
    {
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: { ...process.env, ANTHEM_PRESENTER_DEV_URL: `http://localhost:${port}` },
    },
  );
  electron.on('exit', (code) => {
    killTree(vite);
    // Pass Electron's exit code through so a crash doesn't look like a normal exit.
    process.exit(code ?? 0);
  });
}

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

function checkReady(output) {
  if (ready) return;
  startupBuffer = (startupBuffer + output.replace(ANSI_PATTERN, '')).slice(-2000);
  if (/\bready in\b/i.test(startupBuffer)) {
    ready = true;
    startElectron();
  }
}

vite.stdout.on('data', (chunk) => {
  const output = chunk.toString();
  process.stdout.write(output);
  checkReady(output);
});
vite.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  checkReady(chunk.toString());
});

// Fallback: start Electron once the dev server answers HTTP, even if the banner is missed.
const pollStarted = Date.now();
const poll = setInterval(async () => {
  if (ready || Date.now() - pollStarted > 30_000) {
    clearInterval(poll);
    return;
  }
  try {
    await fetch(`http://localhost:${port}`);
    ready = true;
    clearInterval(poll);
    startElectron();
  } catch {
    // not up yet
  }
}, 500);
vite.on('error', (error) => {
  console.error(error);
  process.exit(1);
});
vite.on('exit', (code) => {
  if (!ready) console.error(`Vite exited before becoming ready (code ${code ?? 'unknown'}).`);
  if (!electron) process.exit(code ?? 1);
});

process.on('exit', () => {
  killTree(vite);
  killTree(electron);
});
