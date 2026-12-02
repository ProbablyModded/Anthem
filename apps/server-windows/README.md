# Anthem Server for Windows

A Windows installer for the Anthem server. It installs a small tray app that runs the server
in the background and opens Anthem in your browser.

- **Runtime:** the server runs on a bundled Node.js runtime, so nothing else needs to be installed.
- **Data:** the database, media, fonts and logs live in `%ProgramData%\Anthem`, never in the install folder. Uninstalling or updating keeps them.
- **Tray menu:**
  - Open Anthem
  - Stop / Start / Restart server
  - Start with Windows (a tray checkbox in the NSIS installer, or Windows Startup settings in the Store build)
  - Open data folder
  - Open server log
  - Quit
- **Port:** 3000 by default. To change it, set `"port"` in `%ProgramData%\Anthem\server-settings.json` and restart the server from the tray menu. Other people on the network can open `http://<this-pc>:3000`.
- **First run:** the app opens the setup page (`/setup`) to create the administrator account and name the church. From another computer the page asks for a one-time setup code: tray menu → Show setup code. The page locks itself once the account exists.
- **ffmpeg:** used for video thumbnails and transcoding. It is not bundled. Install it (for example `winget install Gyan.FFmpeg`), or set `FFMPEG_PATH` / `FFPROBE_PATH` in the system environment. Everything else works without it.

## Building the installer

From a full checkout with root dependencies installed (`npm ci` at the root), Node 24+ and ffmpeg on PATH (for the Android TV copies of the built-in backgrounds):

```powershell
npm --prefix apps/server-windows install
npm run package:server
```

The installer is written to `apps/server-windows/release/Anthem Server Setup <version>.exe`.

`scripts/stage.mjs` builds the web app and lays out the server, its production dependencies, `tsx` and the Node.js runtime in `stage/`. electron-builder then packs that next to the tray app.

For testing, `ANTHEM_DATA_DIR` and `ANTHEM_SERVER_PORT` override the data folder and port.

## Testing an installer without touching the PC's Start Menu

Install it per-user into a temporary folder **without shortcuts**, test it, then uninstall it:

```powershell
& ".\Anthem Server Setup <version>.exe" /S /currentuser --updated /D=C:\temp\anthem-server-test
& "C:\temp\anthem-server-test\Uninstall Anthem Server.exe" /S /currentuser
```

- `/currentuser` keeps everything per-user: the install folder, the uninstall entry, and the Start Menu shortcut in your own profile, never `C:\ProgramData\...\Start Menu`.
- `--updated` stops it creating a desktop shortcut.
- The silent uninstall removes the shortcut and the uninstall entry. Check that nothing named "Anthem Server" is left in either Start Menu folder.
- Don't delete a test folder without running its uninstaller, or its Start Menu shortcut is left pointing at nothing.
- Before launching the test copy, set `ANTHEM_DATA_DIR` and `ANTHEM_SERVER_PORT` so it doesn't use `%ProgramData%\Anthem` or port 3000.

## Microsoft Store

Anthem Server and Anthem Presenter Store releases are being prepared. On the first Store launch, Anthem Server opens its setup page in the browser. Later starts stay in the tray and show a notification; click the tray icon to open Anthem. The PC must stay signed in while other computers use the server. If Windows Firewall asks on first start, choose **Allow** so devices on the church network can connect. FFmpeg remains a separate install: `winget install Gyan.FFmpeg`.

The Store and NSIS versions share `%ProgramData%\Anthem` and port 3000. Install and run only one Anthem Server build at a time.
