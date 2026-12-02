# Getting Anthem Presenter and Anthem Server onto the Microsoft Store

This is a self-contained work order. It assumes the reader has the repository but not the history behind it. Steps marked **NICK ONLY** need Nick's own Microsoft account, ID or decisions, and nobody else can do them. Every other step is code, config or testing work.

Background on why the Store and not a certificate: see `docs/WINDOWS_SIGNING.md`. In short, Microsoft signs every package it accepts into the Store, for free, so Store installs show no "Windows protected your PC" (SmartScreen) warning.

---

## 1. Project background

- **Anthem** is free, open-source (AGPL-3.0-only) worship planning and presentation software for churches. Repo: <https://github.com/ProbablyModded/anthem>, default branch `main`. Nick is the only contributor, and commits go straight to `main`.
- Two Windows desktop apps ship today as unsigned NSIS `.exe` installers on GitHub Releases. Both are Electron 45 apps packaged with electron-builder 26, both are version `0.3.0`, and Node 24+ is required:
  - **Anthem Presenter** (`apps/presenter`): the booth app. It has a control window and projector/stage output windows. It also runs a local LAN web server for stage displays and remotes, and an optional OSC listener on UDP 9000. It caches services and media under Electron's `userData`, and signs in to the church's Anthem server. Includes an embedded CCLI SongSelect window.
  - **Anthem Server** (`apps/server-windows`): a tray-only app with no window. It starts the Anthem web server on a bundled `node.exe` (`node --import tsx src/index.ts`), listening on `0.0.0.0:3000`. It keeps all data in `%ProgramData%\Anthem` and opens `http://localhost:3000` in the browser. On first run, an NSIS install opens `/setup` and enables "start when I sign in" with `app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] })`. Store installs use a packaged startup task instead.
- Brand: the logo is "layered screens", and the navy background colour is `#0b1020`. Source icons are `apps/presenter/build/icon.png` and `apps/server-windows/build/icon.png`.

### Repo layout that matters here

```
package.json                     root scripts: NSIS and Store package commands
apps/presenter/package.json      NSIS config and Store package script
apps/presenter/electron-builder.store.cjs  Store AppX config
apps/presenter/electron/main.cjs Electron main process
apps/presenter/build/            icon.png, icon.ico; generated appx/ tile assets
apps/server-windows/package.json NSIS config and Store package script
apps/server-windows/electron-builder.store.cjs  Store AppX config
apps/server-windows/electron/main.cjs  tray app
apps/server-windows/scripts/stage.mjs  lays out server + node.exe in stage/
apps/server-windows/scripts/after-pack.cjs copies stage/node_modules into the packed app
apps/server-windows/build/       icon.png, icon.ico, tray.png; generated appx/ tile assets
scripts/generate-appx-assets.ps1 generates Store tile PNGs from both icons
docs/                            build instructions, submission checklist, privacy policy
```

### Build commands (run on Windows, from the repo root)

```powershell
npm ci
npm --prefix apps/presenter install
npm --prefix apps/server-windows install
npm run package:presenter   # NSIS installer
npm run package:server      # NSIS installer (needs ffmpeg on PATH for the stage step)
npm run package:store:presenter # AppX package; needs Partner Center identity values
npm run package:store:server    # AppX package; needs Partner Center identity values and ffmpeg on PATH
```

`.appx`/MSIX packages can only be built on Windows. electron-builder fetches its own `makeappx` tooling.

---

## 2. Partner Center setup (NICK ONLY)

1. Go to <https://storedeveloper.microsoft.com>, click **Get started for free**, and choose **Individual developer**. This is the only entry point for the free flow, so don't start from Partner Center directly.
2. Sign in with a Microsoft account. Complete identity verification with a government ID and a selfie on your phone. There is no fee and no card.
3. In Partner Center, go to **Apps and games → New product → MSIX or PWA app**. Reserve **Anthem Presenter**.
4. Repeat step 3 and reserve **Anthem Server**. (Plain "Anthem" is very likely taken.)
5. For each product, open **Product management → Product identity** and copy these three values:
   - `Package/Identity/Name` (looks like `12345NickHighland.AnthemPresenter`)
   - `Package/Identity/Publisher` (looks like `CN=1A2B3C4D-....`)
   - `Package/Properties/PublisherDisplayName`
6. Use the six values as build-time environment variables. `Publisher` and `PublisherDisplayName` are shared by both products. The values stay out of source control; see [MICROSOFT_STORE_BUILD.md](MICROSOFT_STORE_BUILD.md) for the exact variable names and build commands.

---

## 3. Code and config changes: Anthem Presenter

### 3.1 Store package config

The regular Presenter build remains an NSIS installer. The Store AppX target is defined in `apps/presenter/electron-builder.store.cjs`, so it can use the Partner Center identity values without putting placeholders in `package.json` or changing the existing installer.

After reserving the Presenter product, set these PowerShell environment variables from Product identity:

```powershell
$env:ANTHEM_PRESENTER_IDENTITY_NAME = "<Presenter Package/Identity/Name>"
$env:ANTHEM_STORE_PUBLISHER = "<Package/Identity/Publisher, including CN=>"
$env:ANTHEM_STORE_PUBLISHER_DISPLAY_NAME = "<PublisherDisplayName>"
npm run package:store:presenter
```

The Store command generates tile images and writes the unsigned `.appx` to `apps/presenter/release/`. Missing identity values stop the build with a clear error. Do not add a certificate for the Store upload. Microsoft signs packages accepted into the Store.

The version in `package.json` must remain three numbers (for example, `0.3.0`). electron-builder converts it to a four-part package version. Every Store update needs a higher version.

### 3.2 Tile and logo images

The Store build script `scripts/generate-appx-assets.ps1` creates these PNGs from each app's `build/icon.png` on a `#0b1020` background. The `package:store` scripts run it before electron-builder, so the generated files appear under each app's `build/appx/` folder before packaging.

| File | Size (px) |
| --- | --- |
| `StoreLogo.png` | 50×50 |
| `Square44x44Logo.png` | 44×44 |
| `Square150x150Logo.png` | 150×150 |
| `Wide310x150Logo.png` | 310×150 |
| `LargeTile.png` | 310×310 |
| `SmallTile.png` | 71×71 |

### 3.3 Runtime behaviour to check

These behaviours don't need code changes, but they must work in the packaged build:

- `app.getPath('userData')` is redirected into the package's private AppData folder. That is fine, but it means a Store install and an NSIS install keep separate settings and caches.
- The install folder is read-only, and nothing in `main.cjs` writes there. Keep it that way.
- The LAN web server and the OSC UDP listener still work. Windows Firewall asks the first time a port opens.

---

## 4. Code and config changes: Anthem Server

### 4.1 Store package config with a startup task

The regular Server build remains an NSIS installer. Its Store AppX configuration is in `apps/server-windows/electron-builder.store.cjs`. It uses the same shared Publisher values as Presenter and the Server identity name assigned after reserving its product:

```powershell
$env:ANTHEM_SERVER_IDENTITY_NAME = "<Server Package/Identity/Name>"
$env:ANTHEM_STORE_PUBLISHER = "<Package/Identity/Publisher, including CN=>"
$env:ANTHEM_STORE_PUBLISHER_DISPLAY_NAME = "<PublisherDisplayName>"
npm run package:store:server
```

The Store command generates the tile images, stages the server and Node.js runtime, then writes the unsigned `.appx` to `apps/server-windows/release/`. Missing identity values stop the build with a clear error. The Server AppX config sets `addAutoLaunchExtension: true`.

After building, open the generated manifest from the `.appx` (rename it to `.zip`, or look in electron-builder's intermediate output folder) and confirm that a `<desktop:StartupTask ... Enabled="true" ...>` element is there. Windows turns a packaged desktop app's startup task on after the user has launched the app once, and the user can switch it off in **Settings → Apps → Startup**.

`extraResources` (the staged server and `node.exe`) and the `afterPack` hook stay as they are. They apply to the AppX target too. Check that `resources/server/node/node.exe` and `resources/server/node_modules` are inside the built package.

### 4.2 Make the tray app MSIX-aware (`apps/server-windows/electron/main.cjs`)

Electron sets `process.windowsStore === true` when the app runs from an MSIX/Store package. Use it to change three things:

1. **Don't call `setLoginItemSettings` in Store builds.** It writes a registry Run key, which does not work from a package, and the startup task replaces it. Wrap the first-run block:

   ```js
   const isStore = process.windowsStore === true;
   if (!isStore && !settings.loginItemConfigured && app.isPackaged) {
     app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
     writeSettings({ loginItemConfigured: true });
   }
   ```

2. **Replace the "Start when I sign in to Windows" checkbox in Store builds.** In `refreshTray()`, when `isStore` is true, show a plain item, **Start with Windows settings…**, that runs `shell.openExternal('ms-settings:startupapps')`. Keep the existing checkbox for the NSIS build.

3. **Don't open the browser when started by the startup task.** A startup task can't pass `--hidden`, so a Store build can't tell an automatic start from a manual one. In Store builds:
   - Open the browser automatically only on the very first run. Use a new `writeSettings({ storeFirstRunDone: true })` flag, which also covers the case where the server is not set up yet and `/setup` must open.
   - On later starts, stay in the tray and show one notification: "Anthem Server is running. Click the tray icon to open Anthem."
   - Launching it again from the Start menu while it is running already opens the browser, through the existing `second-instance` handler.

   Concretely, compute `openWhenReady` as `isStore ? !readSettings().storeFirstRunDone : !startedHidden`. Set `storeFirstRunDone` after the first successful start.

4. **Data folder.** Keep `%ProgramData%\Anthem`. Packaged full-trust apps can write there, because only `%AppData%` writes are redirected. This keeps data shared with the NSIS install and preserved across uninstall. Add a line to `apps/server-windows/README.md` saying that the Store and NSIS versions share this folder, so only one of them should be installed or running, since both use port 3000.

### 4.3 README updates

In `apps/server-windows/README.md` and the root `README.md`, add a short "Microsoft Store" note to each:

- Both apps are available from the Store.
- The server needs the PC to stay signed in.
- The first time, click **Allow** on the Windows Firewall prompt so other computers can connect.
- ffmpeg is still a separate install (`winget install Gyan.FFmpeg`).

---

## 5. Privacy policy (required by the Store)

Both apps have sign-in and network features, so each listing needs a privacy policy URL. Commit this as `docs/PRIVACY.md`, and use `https://github.com/ProbablyModded/anthem/blob/main/docs/PRIVACY.md` as the URL for both listings. Nick should read it and confirm it before it is used.

```markdown
# Anthem privacy policy

Last updated: <date>

Anthem is self-hosted. Anthem Server runs on your church's own computer, and Anthem Presenter connects only to the Anthem Server your church sets up. The Anthem project does not run any servers, does not collect analytics or telemetry, and never receives your data.

**What Anthem stores, on your own server:** user accounts (name, email, password hash), services, songs, slides, media, comments and settings. Your church's administrator controls this data and can back it up, export it or delete it.

**What Anthem Presenter stores on the booth computer:** a cached copy of published services and media for offline use, plus its own settings.

**Connections to other services happen only when you turn them on or use them:**
- CCLI SongSelect, when you sign in to SongSelect in the presenter to import songs.
- Spotify, when an administrator connects a Spotify account.
- API.Bible, when an administrator adds an API.Bible key. API.Bible requires usage reporting (FUMS) for the verses shown.
- Open-Meteo, for the weather widget on signage screens, if you use it.
- Email, through your own mail server settings, for password resets and notifications.
- Webhooks, to addresses your administrator configures.

Each of these services has its own privacy policy.

**Contact:** open an issue at https://github.com/ProbablyModded/anthem/issues
```

---

## 6. Build and test locally before submitting

1. **Build:** set the four environment variables in [MICROSOFT_STORE_BUILD.md](MICROSOFT_STORE_BUILD.md), then run `npm run package:store:presenter` and `npm run package:store:server`. The Store commands generate all tile PNGs before packaging. Each app's `release/` folder contains its `.appx`; the regular `package:presenter` and `package:server` commands still produce NSIS installers.
2. **Test-sign a copy for local install.** An unsigned `.appx` can't be installed. In PowerShell, make a self-signed certificate whose subject exactly matches the `publisher` value:

   ```powershell
   $cert = New-SelfSignedCertificate -Type Custom -Subject "<publisher value, e.g. CN=1A2B...>" `
     -KeyUsage DigitalSignature -FriendlyName "Anthem test" -CertStoreLocation "Cert:\CurrentUser\My" `
     -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
   $pwd = ConvertTo-SecureString -String "test" -Force -AsPlainText
   Export-PfxCertificate -Cert $cert -FilePath C:\temp\anthem-test.pfx -Password $pwd
   Import-PfxCertificate -FilePath C:\temp\anthem-test.pfx -CertStoreLocation Cert:\LocalMachine\TrustedPeople -Password $pwd   # run as admin
   ```

   Then build a test copy with `$env:CSC_LINK="C:\temp\anthem-test.pfx"; $env:CSC_KEY_PASSWORD="test"`, and double-click the `.appx` to install it. **Clear both variables before making the upload build**, and never commit the PFX.
3. **Test checklist for the Presenter (Store copy):**
   - [ ] It launches, signs in, loads a published service, and works offline after preparing.
   - [ ] Output and stage windows open on a second display.
   - [ ] The stage/remote LAN page opens from a phone (allow the firewall prompt).
   - [ ] OSC on UDP 9000 responds, if enabled.
   - [ ] The SongSelect window opens and imports a song.
   - [ ] Custom fonts and media are cached and display.
   - [ ] Uninstall from Settings → Apps leaves no errors.
4. **Test checklist for the Server (Store copy):**
   - [ ] First launch: the tray icon appears, the browser opens `/setup`, and the server writes to `%ProgramData%\Anthem`.
   - [ ] Another PC can open `http://<pc>:3000` after allowing the firewall prompt.
   - [ ] Sign out and in again: the server starts automatically without opening the browser, and the notification shows.
   - [ ] **Settings → Apps → Startup** shows Anthem Server, and switching it off stops the auto-start.
   - [ ] The tray menu's Stop, Start, Restart, Open data folder, Open server log and Quit all work.
   - [ ] Launching from the Start menu while it is running opens the browser.
   - [ ] Video thumbnails work when ffmpeg is installed, and nothing breaks without it.
5. **Run the Windows App Certification Kit.** It comes with the Windows SDK. Run it on each `.appx` (`appcert.exe` or the "Windows App Cert Kit" app) and fix any failures before uploading.

---

## 7. Submitting (NICK ONLY: the account is his)

Do this once for each product, in Partner Center, under the product's **Start your submission**:

1. **Pricing and availability:** set the price to Free, choose all markets, and set visibility to Public.
2. **Properties:**
   - Category: **Productivity**. Secondary category, if offered: **Utilities & tools** for the server.
   - Privacy policy URL: the URL from section 5.
   - Website: <https://github.com/ProbablyModded/anthem>. Support contact: the GitHub issues URL.
   - Check **"This product accesses, collects or transmits personal information"**.
3. **Age ratings:** fill in the IARC questionnaire honestly. Anthem has no violence or gambling. It does have user accounts and user-to-user content (comments, shared services), so answer yes to "users can interact/share content". It will most likely come out at 3+ or 7+ / Everyone.
4. **Packages:** upload the **unsigned** `.appx` from the normal build. Device family: Windows 10/11 Desktop.
5. **Store listing (en-US):** use the text in section 8. Screenshots: at least one, 1366×768 or larger. Up to 10 are allowed. Suggested shots are in section 8.
6. **Submission options → Notes for certification:** paste the matching note from section 9.
7. Submit. Certification usually takes up to 3 business days. If it is rejected, the report says why, and you fix it and resubmit.

---

## 8. Store listing text

### Anthem Presenter

**Short description (≤ 100 characters):**
> Worship presentation for the booth: lyrics, scripture and media on every screen, even offline.

**Description:**
> Anthem Presenter is the booth app for Anthem, free and open-source worship planning and presentation software for churches.
>
> Your team plans the service and designs slides in Anthem in the browser during the week. At the booth, Anthem Presenter downloads the published service and all of its media, so Sunday runs smoothly even if the internet drops.
>
> • Run lyrics, scripture, announcements, video and images on projectors and TVs
> • Mirrored and stacked outputs, a stage display for the band and a confidence monitor
> • Phone and tablet remote and stage pages over your local network
> • The full Anthem Service Editor built in: songs, scripture, slide design and service planning
> • Import songs from CCLI SongSelect with your church's own account
> • Stream Deck, Companion, MIDI and OSC control, plus lighting cues
> • Works offline once a service is prepared
>
> Anthem Presenter connects to an Anthem Server that your church runs (also available in the Store). No cloud account, subscription or analytics.

**What's new in this version:** First Microsoft Store release.

**Search terms (up to 7):** worship, church, lyrics, presentation, projector, songs, scripture

**Screenshots to take (1920×1080):**
1. The Presentation console with a song live
2. The projector output showing a lyric slide
3. The stage display
4. The Service Editor slide designer
5. The SongSelect import window

### Anthem Server

**Short description:**
> Run your church's own Anthem server on a Windows PC: planning, slides and presentation for the whole team.

**Description:**
> Anthem Server runs the Anthem worship planning and presentation server on a Windows PC at your church. It sits in the system tray, keeps running in the background, and serves Anthem to everyone on your network in their browser.
>
> • Plan services, songs and scripture together, and design slides in the browser
> • Comments, review and publishing, with version history
> • Band charts with transposition, stage tablets and audience pages
> • Signage screens for lobby TVs
> • Your data stays on your own PC. There is no cloud account, subscription or analytics
>
> After installing, Anthem opens in your browser to create the administrator account. Other computers on your network can then open http://<this-pc>:3000 (allow the Windows Firewall prompt the first time). The PC needs to stay on and signed in while people use Anthem. Video thumbnails need ffmpeg (winget install Gyan.FFmpeg).
>
> Use Anthem Presenter (also in the Store) at the booth to present services from this server.

**What's new in this version:** First Microsoft Store release.

**Search terms:** worship, church, planning, server, songs, service planning, self-hosted

**Screenshots to take (1920×1080):**
1. The service planning page in the browser
2. The slide designer
3. The band chart view
4. The tray menu
5. The setup page

---

## 9. Notes for certification

**Anthem Presenter:**
> Anthem Presenter is the booth client for Anthem, a self-hosted worship presentation system. It needs an Anthem Server to sign in to. To test it, install "Anthem Server" from the Store (or use a test server at <URL Nick provides>), and sign in with <test account Nick provides>. It opens a local web server on the LAN for stage displays and remotes, and an optional OSC listener on UDP 9000, so a Windows Firewall prompt is expected. The SongSelect feature needs a CCLI SongSelect account and is optional.

**Anthem Server:**
> Anthem Server is a system tray app with no main window. On first launch it starts a local web server on port 3000 and opens http://localhost:3000/setup in the default browser to create an administrator account. Use any name, email and password. It stores data in %ProgramData%\Anthem. It registers a startup task, which the user can turn off in Settings → Apps → Startup, so the server is available after sign-in. A Windows Firewall prompt is expected when it starts listening. ffmpeg is optional and only used for video thumbnails.

(**NICK ONLY:** the presenter note needs a reachable test server and test login, or a sentence telling the tester to install Anthem Server first. Decide which before submitting.)

---

## 10. Updates after the first release

- Bump `version` in each app's `package.json`, run its `package:store` command, and upload the new `.appx` in a new submission. The Store updates installed copies automatically.
- Keep the NSIS `.exe` on GitHub Releases for people who don't use the Store. It stays unsigned until SignPath signing is set up (see `docs/WINDOWS_SIGNING.md`).

## Done when

- [ ] Both Store build configs resolve the real Partner Center identity values supplied at build time; no placeholder identities are committed.
- [ ] Tile images exist for both apps.
- [ ] The server's `main.cjs` handles `process.windowsStore` (no login item, settings link, quiet auto-start).
- [ ] `docs/PRIVACY.md` is committed.
- [ ] Both test checklists in section 6 pass, and WACK passes.
- [ ] Both submissions pass certification and are live.
