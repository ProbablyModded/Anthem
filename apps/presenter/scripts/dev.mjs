import { spawn } from 'node:child_process';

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
  electron.on('exit', () => {
    vite.kill();
    process.exit(0);
  });
}

vite.stdout.on('data', (chunk) => {
  const output = chunk.toString();
  process.stdout.write(output);
  startupBuffer = (startupBuffer + output).slice(-2000);
  if (/\bready in\b/i.test(startupBuffer)) {
    ready = true;
    startElectron();
  }
});
vite.stderr.on('data', (chunk) => process.stderr.write(chunk));
vite.on('error', (error) => {
  console.error(error);
  process.exit(1);
});
vite.on('exit', (code) => {
  if (!ready) console.error(`Vite exited before becoming ready (code ${code ?? 'unknown'}).`);
  if (!electron) process.exit(code ?? 1);
});

process.on('exit', () => {
  if (!vite.killed) vite.kill();
  if (electron && !electron.killed) electron.kill();
});
