// Anthem Server for Windows: a tray app that runs the Anthem server in the background.
// The server runs on the bundled Node.js runtime (resources/server/node/node.exe); its data
// (database, media, fonts, logs) lives in %ProgramData%\Anthem, never in the install folder.
const { app, Menu, Notification, Tray, nativeImage, shell, dialog } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PORT = 3000;
const dataDir = process.env.ANTHEM_DATA_DIR || path.join(process.env.ProgramData || 'C:\\ProgramData', 'Anthem');
const logDir = path.join(dataDir, 'logs');
const settingsFile = path.join(dataDir, 'server-settings.json');
const serverRoot = app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(__dirname, '..', 'stage');
const nodeExe = path.join(serverRoot, 'node', process.platform === 'win32' ? 'node.exe' : 'node');
const startedHidden = process.argv.includes('--hidden');
const isStore = process.windowsStore === true;

let tray = null;
let child = null;
let status = 'stopped'; // stopped | starting | running | error
let stopping = false;
let restarts = 0;
let openWhenReady = isStore ? !readSettings().storeFirstRunDone : !startedHidden;
let logStream = null;

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2));
  return next;
}

function port() {
  const fromEnv = Number(process.env.ANTHEM_SERVER_PORT);
  if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
  const saved = Number(readSettings().port);
  return Number.isInteger(saved) && saved > 0 && saved < 65536 ? saved : DEFAULT_PORT;
}

function url() {
  return `http://localhost:${port()}`;
}

// First run: the server writes a one-time setup code here until the administrator account exists.
const setupCodeFile = path.join(dataDir, 'setup-code.txt');
function setupCode() {
  try {
    return fs.readFileSync(setupCodeFile, 'utf8').trim();
  } catch {
    return '';
  }
}

function showSetupCode() {
  const code = setupCode();
  void dialog.showMessageBox({
    type: 'info',
    title: 'Anthem Server setup',
    message: code ? `Setup code: ${code}` : 'Anthem is already set up.',
    detail: code
      ? `Open ${url()}/setup to create the administrator account. On this computer no code is needed; from another computer, enter this code on the setup page.`
      : 'Sign in with the administrator account created during setup.',
    buttons: code ? ['Open setup page', 'Close'] : ['OK'],
  }).then((result) => {
    if (code && result.response === 0) void shell.openExternal(`${url()}/setup`);
  });
}

function log(line) {
  try {
    if (!logStream) {
      fs.mkdirSync(logDir, { recursive: true });
      logStream = fs.createWriteStream(path.join(logDir, 'server.log'), { flags: 'a' });
    }
    logStream.write(`${new Date().toISOString()} ${line}\n`);
  } catch {
    // Logging must never stop the server.
  }
}

function setStatus(next) {
  status = next;
  refreshTray();
}

function startServer() {
  if (child) return;
  if (!fs.existsSync(nodeExe)) {
    setStatus('error');
    dialog.showErrorBox('Anthem Server', `The bundled Node.js runtime is missing:\n${nodeExe}\n\nReinstall Anthem Server.`);
    return;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  stopping = false;
  setStatus('starting');
  log(`starting server on port ${port()} (data: ${dataDir})`);
  // Run from apps/server (as `npm start` does) so tsx picks up its tsconfig and the @anthem/shared path.
  child = spawn(nodeExe, ['--import', 'tsx', path.join('src', 'index.ts')], {
    cwd: path.join(serverRoot, 'apps', 'server'),
    windowsHide: true,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATA_DIR: dataDir,
      PORT: String(port()),
      HOST: readSettings().host || '0.0.0.0',
      PUBLIC_URL: readSettings().publicUrl || url(),
    },
  });
  child.stdout.on('data', (chunk) => log(String(chunk).trimEnd()));
  child.stderr.on('data', (chunk) => log(String(chunk).trimEnd()));
  child.on('exit', (code) => {
    log(`server exited (${code})`);
    child = null;
    if (stopping) {
      setStatus('stopped');
      return;
    }
    // Unexpected exit: try again a few times, then report.
    if (restarts < 5) {
      restarts += 1;
      setStatus('starting');
      setTimeout(startServer, 3000);
    } else {
      setStatus('error');
      notify('Anthem Server stopped', 'It could not keep running. Open the log from the tray menu for details.');
    }
  });
  void waitUntilReady();
}

async function waitUntilReady() {
  for (let attempt = 0; attempt < 120 && child; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port()}/api/health`, { cache: 'no-store' });
      if (response.ok) {
        restarts = 0;
        setStatus('running');
        const firstRun = Boolean(setupCode());
        if (isStore) {
          const storeFirstRun = !readSettings().storeFirstRunDone;
          if (storeFirstRun) writeSettings({ storeFirstRunDone: true });
          if (openWhenReady || storeFirstRun) {
            openWhenReady = false;
            void shell.openExternal(firstRun ? `${url()}/setup` : url());
          } else {
            notify('Anthem Server', 'Anthem Server is running. Click the tray icon to open Anthem.');
          }
        } else if (openWhenReady || firstRun) {
          openWhenReady = false;
          void shell.openExternal(firstRun ? `${url()}/setup` : url());
        }
        return;
      }
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function stopServer() {
  return new Promise((resolve) => {
    if (!child) {
      setStatus('stopped');
      resolve();
      return;
    }
    stopping = true;
    const current = child;
    const timer = setTimeout(() => {
      try {
        current.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    }, 5000);
    current.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    current.kill();
  });
}

function notify(title, body) {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

function statusLabel() {
  return status === 'running'
    ? `Running at ${url()}`
    : status === 'starting'
      ? 'Starting…'
      : status === 'error'
        ? 'Stopped (error)'
        : 'Stopped';
}

function refreshTray() {
  if (!tray) return;
  const loginEnabled = !isStore && app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
  tray.setToolTip(`Anthem Server: ${statusLabel()}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Anthem Server: ${statusLabel()}`, enabled: false },
      { type: 'separator' },
      { label: 'Open Anthem', enabled: status === 'running', click: () => void shell.openExternal(setupCode() ? `${url()}/setup` : url()) },
      ...(setupCode() ? [{ label: 'Show setup code…', click: showSetupCode }] : []),
      child
        ? { label: 'Stop server', click: () => void stopServer() }
        : { label: 'Start server', click: () => { restarts = 0; startServer(); } },
      { label: 'Restart server', enabled: Boolean(child), click: async () => { await stopServer(); restarts = 0; startServer(); } },
      { type: 'separator' },
      isStore
        ? { label: 'Start with Windows settings…', click: () => void shell.openExternal('ms-settings:startupapps') }
        : {
            label: 'Start when I sign in to Windows',
            type: 'checkbox',
            checked: loginEnabled,
            click: (item) => {
              app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] });
              refreshTray();
            },
          },
      { label: 'Open data folder', click: () => void shell.openPath(dataDir) },
      { label: 'Open server log', click: () => void shell.openPath(path.join(logDir, 'server.log')) },
      { type: 'separator' },
      { label: 'Quit (stops the server)', click: () => void quit() },
    ]),
  );
}

async function quit() {
  await stopServer();
  app.exit(0);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // Opening the app again just opens Anthem in the browser.
    if (status === 'running') void shell.openExternal(url());
    else openWhenReady = true;
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('app.anthem.server');
    // NSIS builds use a Run key; Store builds use their packaged startup task.
    const settings = readSettings();
    if (!isStore && !settings.loginItemConfigured && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
      writeSettings({ loginItemConfigured: true });
    }
    const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'tray.png'));
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
    tray.on('click', () => {
      if (status === 'running') void shell.openExternal(url());
    });
    refreshTray();
    startServer();
  });

  // A tray app: no windows, keep running until Quit.
  app.on('window-all-closed', () => undefined);
  app.on('before-quit', () => {
    if (child) {
      stopping = true;
      child.kill();
    }
  });
}
