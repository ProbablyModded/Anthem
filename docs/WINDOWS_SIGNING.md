# Windows code signing plan (free)

Status: plan only, nothing applied yet. Researched 2 December 2026.
Step-by-step Store work order: [MICROSOFT_STORE_SUBMISSION.md](MICROSOFT_STORE_SUBMISSION.md).

Scope: Anthem Presenter (`apps/presenter`). Anthem Server (`apps/server-windows`) is covered in [Anthem Server on the Store](#anthem-server-on-the-store).

## Where we are today

- `apps/presenter/package.json` builds an unsigned NSIS installer (`win.target: ["nsis"]`). There is no `signtoolOptions`, `appx` or certificate setting.
- Installers are built by hand on Nick's PC and uploaded to GitHub Releases (`v0.3.0`, 29 Nov 2026). There are no GitHub Actions workflows.
- The repo is public, licensed AGPL-3.0-only (OSI-approved), and was created on 22 Nov 2026.
- Result: Windows shows "Windows protected your PC" with "Unknown publisher", and users must click **More info → Run anyway**. README.md already notes this.

## Recommendation

**Do both, in this order:**

1. **Microsoft Store (MSIX) now.** It is free, open to an individual worldwide, and Microsoft signs the package, so Store installs get no SmartScreen warning at all. It needs no CI and no approval from a third party. The main cost is a one-time packaging change and a Store review.
2. **Apply to SignPath Foundation for the GitHub download as soon as the CI build exists, and expect to wait.** It signs the `.exe` installer for people who don't use the Store. But the repo is about 10 days old with one public release. SignPath turns away projects without a release history (see [the Lagebuch case](https://github.com/CodeForFire/lagebuch/issues/208)), and acceptance is at their discretion. It also needs a CI build pipeline and some repo cleanup first, so it is the slower track.

**Not recommended: Azure Artifact Signing** (formerly Trusted Signing). It is the easiest signing service, but it is not free (about $9.99/month), and individuals can only use it in the USA and Canada ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)). Keep it as a paid fallback if SignPath says no and a signed direct download matters. OV/EV certificates ($150 to $400+ a year) are not free either.

**Not useful for SmartScreen:** self-signed certificates (blocked for public users), and Sigstore or GitHub build attestations (free, but Windows ignores them).

## Track 1: Microsoft Store (MSIX)

### What it gives you

- Microsoft re-signs the MSIX after certification, so a Store install has a trusted signature and no SmartScreen prompt.
- The Store handles updates.
- It does not sign the `.exe` on GitHub Releases. Those downloads stay unsigned until Track 2 lands.

### Steps Nick must do himself

1. Go to <https://storedeveloper.microsoft.com> and click **Get started for free → Individual developer**. That page is the only entry point for the free flow. Other paths, such as signing up through Partner Center directly, show the old paid flow.
2. Sign in with a Microsoft account. Verify your identity with a government ID and a selfie on your phone. There is no fee and no credit card.
3. In Partner Center, open **Apps and games → New product → MSIX or PWA app** and reserve a name. "Anthem" is likely taken (the EA game), so try **Anthem Presenter**.
4. Open **Product management → Product identity** and copy three values: `Package/Identity/Name`, `Package/Identity/Publisher` (it looks like `CN=XXXXXXXX-...`), and `Package/Properties/PublisherDisplayName`.
5. Publish a privacy policy URL. Anthem signs users in and talks to the church server, so the Store will ask for one. A page in the repo, such as `docs/PRIVACY.md` on GitHub, is enough.
6. After the build exists (below), create a submission. Upload the `.appx`, fill in the description, screenshots, age rating questionnaire, pricing (Free) and markets, then submit. Certification takes up to about 3 business days.

### Config changes (for a later commit)

Add an `appx` target next to `nsis` in `apps/presenter/package.json`, using the values from step 4:

```jsonc
"win": {
  "icon": "build/icon.ico",
  "target": ["nsis", "appx"]
},
"appx": {
  "identityName": "<Package/Identity/Name>",
  "publisher": "CN=<from Partner Center>",
  "publisherDisplayName": "<PublisherDisplayName>",
  "applicationId": "AnthemPresenter",
  "displayName": "Anthem Presenter",
  "backgroundColor": "#0b1020",
  "languages": ["en-US"]
}
```

- Leave the `.appx` unsigned when it is uploaded to the Store. Microsoft signs it.
- Add Store tile images under `apps/presenter/build/appx/`: `StoreLogo.png` (50×50), `Square44x44Logo.png`, `Square150x150Logo.png`, and `Wide310x150Logo.png`. Without them, electron-builder uses placeholder art. Make them from the layered-screens logo.
- The appx target must be built on Windows, so `npm run package:presenter` on Nick's PC is fine.

### Catches to check before submitting

- **Individual account rule.** Individual accounts are for distribution "not in relation to their business, trade, or profession." A free open-source project fits. If Anthem later becomes a paid product of a company, open a Company account, which is also free but needs a D-U-N-S number. An individual account cannot be converted.
- **MSIX runtime differences.** The install folder is read-only, and some `%AppData%` writes are virtualised per package. Anthem keeps its data in Electron's `userData`, which works, but test offline caching, font caching, the SongSelect window, the OSC listener on UDP 9000, and the stage/remote web server in the MSIX build. Windows Firewall still asks the first time a port is opened.
- **Two copies.** Someone with both the Store app and the NSIS install gets two separate apps with separate data. Say in the README which one to use.
- **Store review** can reject an app over metadata, missing privacy policy, or crashes on a clean machine. Fixes are a resubmission, not a cost.

## Track 2: SignPath Foundation (signed `.exe` on GitHub)

### Eligibility against this repo

| SignPath condition ([terms](https://signpath.org/terms.html)) | Anthem today |
| --- | --- |
| OSI-approved license, no commercial dual-licensing | Yes, AGPL-3.0-only |
| Source in a repository the team owns | Yes, public on GitHub |
| No proprietary, non-open-source component | Mostly. See the two items below |
| Actively maintained | Yes |
| Already released in the form to be signed | Yes, `v0.3.0` NSIS installer, but very new |
| Functionality described on the download page | Partly. Release notes should describe the app |
| Built from source in a verifiable, automated way | **No.** Needs a GitHub Actions build |
| MFA on GitHub and SignPath for every team member | Nick must check |
| "Code signing policy" on the home page | **No.** Needs a README section |
| Privacy policy or "no data transfer" statement | **No.** Needs a short privacy section |

Two items that a reviewer could read as non-open-source content:

- **`agentation`** is a devDependency under the PolyForm Shield license, which is not open source. It is dropped from release builds (`import.meta.env.DEV`), and the built presenter bundle contains no trace of it. To be safe, mention that in the application, or remove the package before applying.
- **Built-in background videos** (`apps/web/public/backgrounds`, bundled into the presenter) came from "free, no copyright" YouTube loops. Their license is not documented. Record the source and license of each, or replace them with CC0 or self-made clips before applying.

Other facts to know:

- The certificate is issued to **SignPath Foundation**. Windows shows "Verified publisher: SignPath Foundation", not Anthem or Nick.
- Every release needs a manual approval click in SignPath.
- SignPath can pause the subscription or revoke the certificate, even retroactively, if the conditions are broken.
- There is no published approval time. Reports range from days to weeks. A rejection for a short release history can be followed by a reapplication later.

### Steps Nick must do himself

1. Turn on two-factor authentication on GitHub, if it isn't on already.
2. Let the CI build (below) produce at least one public release, so the signed form is the same one SignPath sees released.
3. Apply at <https://signpath.org/apply.html> with the repo URL, the license, the Releases URL, and a project description. Mention that Electron, FFmpeg and the other bundled binaries are upstream open-source components, and that `agentation` is dev-only.
4. When accepted, create the SignPath account, turn on MFA there, and note the **organization ID**, **project slug** and **signing policy slug** they set up. Create a CI API token. Add `SIGNPATH_API_TOKEN` as a GitHub Actions secret, and the other three as repository variables.
5. Approve each signing request in SignPath when a release is built.

### Repo changes (for a later commit)

1. **README "Code signing policy" section.** Include the line "Free code signing provided by SignPath.io, certificate by SignPath Foundation", the roles (Nick as author, reviewer and approver), and a link to the privacy policy.
2. **Privacy policy** (`docs/PRIVACY.md`). The presenter only sends data to the Anthem server the church sets up, plus SongSelect or Spotify when the user signs in to them. This doubles as the Store privacy policy.
3. **GitHub Actions workflow** (`.github/workflows/release-windows.yml`) on a GitHub-hosted `windows-latest` runner, triggered by a `v*` tag:
   - Check out the code, set up Node 24, and run `npm ci` at the root and in `apps/presenter`.
   - Run `npx electron-builder --win --dir` in `apps/presenter`. This builds `win-unpacked` without an installer.
   - Upload `win-unpacked` with `actions/upload-artifact`, then submit it to SignPath with `signpath/github-action-submit-signing-request@v1`, setting `wait-for-completion: true` and an `output-artifact-directory`. This signs `Anthem Presenter.exe` and the other executables inside.
   - Build the installer from the signed folder: `npx electron-builder --win nsis --prepackaged <signed win-unpacked>`.
   - Submit the installer `.exe` to SignPath as a second signing request, then attach the signed installer to the GitHub release.
   - Signing twice matters. If only the installer is signed, the app `.exe` it installs is still unsigned.
4. **File metadata.** SignPath checks that the product name and version in every signed file match the project. electron-builder already sets `productName` "Anthem Presenter" and the version from `package.json`. Set the product name in SignPath to match it.

## Anthem Server on the Store

**Yes, it can go on the Store too, as a second listing under the same free account.** It needs a few code changes first, because the tray app relies on things that work differently inside an MSIX package.

### How it is packaged today

`apps/server-windows` builds an NSIS installer for a tray-only Electron app (`electron/main.cjs`):

- It starts a bundled `node.exe` that runs the server with `tsx` on port 3000.
- It keeps all data in `%ProgramData%\Anthem`.
- It turns on "start when I sign in" the first time it runs (`app.setLoginItemSettings`), and launches with `--hidden` at sign-in.

### What changes in an MSIX

| Area | Inside MSIX | Change needed |
| --- | --- | --- |
| Separate listing | Each package has its own identity | Reserve **Anthem Server** in Partner Center and add its own `appx` block (`identityName`, `publisher`, `displayName` "Anthem Server", `applicationId` "AnthemServer"). It's a separate product with its own review, but there's no extra cost |
| Running a background server | Allowed. Electron apps run as full-trust desktop apps (`runFullTrust`), so spawning the bundled `node.exe` and listening on port 3000 works | None |
| Firewall | Same as now. Windows asks the first time `node.exe` listens, and other PCs can only connect after the user allows it. A packaged app can't add firewall rules silently | In the Store description, say to click **Allow** on the firewall prompt |
| Start at sign-in | `setLoginItemSettings` writes a registry Run key, which doesn't work from a package. MSIX uses a declared **startup task** instead, which the user controls in **Settings → Apps → Startup** | Set `"addAutoLaunchExtension": true` in the `appx` block. When `process.windowsStore` is true, hide the tray menu's "Start when I sign in" item or point it to that Settings page. A startup task can't pass `--hidden`, so don't open the browser on automatic starts |
| Start on by default | Windows enables a packaged desktop app's startup task after the user has launched it once, and the user can switch it off in Settings | Keep it on by default, and show a first-run notification that says how to turn it off |
| Data in `%ProgramData%\Anthem` | Full-trust apps can still write there. (Only `%AppData%` writes are redirected into the package.) The data survives uninstall, as it does now, and the NSIS and Store versions share it | Test it. Don't run both versions at once, because they would fight over port 3000 and the same database |
| Install folder | Read-only. `tsx` writes its cache to the temp folder, so that's fine | Check nothing writes under `resources/server` |
| Windows service | MSIX can't install a classic Windows service for Store apps. Anthem doesn't use one; it runs while a user is signed in, as now | None. Mention in the docs that the PC must stay signed in |
| No window | Store testers launch the app and may see only a tray icon | The app already opens `/setup` in the browser on first run. Add a certification note: "tray app; runs a local web server; opens in your browser" |
| ffmpeg | Not bundled, same as now | None |

### Signing

It's the same as the presenter. Microsoft signs the Store package, so Store installs show no SmartScreen warning. The NSIS `.exe` on GitHub stays unsigned until SignPath covers it. With SignPath, the server would be a second artifact in the same project, signed in the same two passes. The bundled `node.exe` is already signed by the Node.js project, which keeps it clear of SignPath's rule that you only sign your own binaries.

### Extra steps for Nick

1. In the same Partner Center account, create a second product and reserve **Anthem Server**. Copy its three identity values.
2. When submitting, use the certification notes field to explain that it is a tray app with a local web server, and that it needs ffmpeg for video thumbnails.

## Expected SmartScreen behaviour

| Route | What a user sees |
| --- | --- |
| Today, unsigned | "Windows protected your PC", Unknown publisher, user must click **More info → Run anyway** |
| Microsoft Store MSIX | No warning. Installs from the Store like any other app |
| SignPath-signed `.exe` | Publisher shows as SignPath Foundation. New releases can still show the blue SmartScreen prompt until the download builds reputation, usually after some hundreds of clean installs. It fades as signed releases keep the same identity |
| Azure Artifact Signing (paid) | Same as SignPath, but the publisher is your verified name |

## Costs

- Microsoft Store individual account: **free** (no registration fee since mid-2025).
- Store listing, signing and updates: **free**. Microsoft's commerce cut only applies if the app is sold through the Store.
- SignPath Foundation: **free** for accepted open-source projects.
- GitHub Actions on a public repo: **free** on GitHub-hosted runners.
- Azure Artifact Signing, if needed later: about **$9.99/month**, individuals in the USA or Canada only.

## Order of work

1. Nick: open the free Store account and reserve "Anthem Presenter". Turn on GitHub 2FA.
2. Code: add the `appx` target and tile images, write `docs/PRIVACY.md`, and test the MSIX build locally.
3. Nick: submit to the Store.
4. Code: add the README code signing policy, document or replace the background videos, and add the GitHub Actions release workflow, unsigned at first.
5. Nick: apply to SignPath Foundation. If turned down for release history, reapply after a few more CI-built releases.
6. Code: wire the SignPath steps into the workflow once the account exists.

## Sources

- Microsoft, [Code signing options for Windows app developers](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) (updated 10 Nov 2026)
- Microsoft, [Open a developer account in Partner Center](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account) (updated 29 Oct 2026)
- Windows Developer Blog, [Microsoft Store expands opportunities for Windows app developers](https://blogs.windows.com/windowsdeveloper/2025/05/19/microsoft-store-expands-opportunities-for-windows-app-developers/) (19 May 2025)
- SignPath Foundation, [Conditions for Open Source projects](https://signpath.org/terms.html)
- [SignPath application write-up](https://zenn.dev/shm_7ec/articles/signpath-oss-code-signing?locale=en) (Feb 2026) and [a rejected application for short release history](https://github.com/CodeForFire/lagebuch/issues/208)
