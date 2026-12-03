# Anthem

![Anthem — Worship Presentation Software](apps/web/public/anthem-banner.png)

Anthem is a self-hosted worship planning, slide design, and presentation system. The team plans and designs from a browser; the booth runs a small desktop presenter with a complete offline copy of the service.

This repository is the first working slice of that product: a Fastify/SQLite server, a React slide designer, a shared slide renderer, and an Electron presenter with mirrored outputs, a stage display, local media caching, and an offline mode.

## What works now

- **Accounts and roles** — administrator, editor, viewer; a first-run setup page creates the administrator (no default password); password changes; admin-created team accounts.
- **Service planning** — create services, add/reorder/remove songs, scripture, media, blank slide decks, and production notes. Items live in Pre-service, Warm-up, Service, or Post-service sections. Duplicate a service as next week's starting point, save it as a reusable template, create a new service from a template, and create up to 12 weekly repeats at once. Every publish is kept in version history, can be compared with the current draft item by item, and can be restored into the current draft.
- **Service flow** — set a service start time, press **Start flow**, loop pre-service content with a countdown, switch to the service automatically at the start time, and loop post-service content afterward. Quick Screen puts a spontaneous message on the audience screen without changing the plan.
- **Full slide designer** — 16:9 canvas; dynamic text variables for live clock, date, service/item/slide names, slide numbers, and countdown; text, images, rectangles/ellipses; drag, resize, rotate numerically, layer order, duplicate/delete; per-element typography, outline, shadow, opacity, fit and alignment; edge alignment, Shift-click multi-select with grouping, multi-drag, align/distribute, smart alignment guides, a visible grid, snap-to-grid, and element locking; shrink-to-fit with overflow warnings; image/video backgrounds with fit, overlay, and gradient fills; crop, brightness/contrast/saturation/hue/blur/grayscale adjustments, circle/rounded masks, and blend modes; element fade/slide/zoom entrance animations; fade, cut, slide, and zoom transitions; slide notes; undo/redo; autosave with conflict detection.
- **Songs library** — title, author, key, tempo, CCLI, copyright, sectioned lyrics, and optional stage chord charts. Generate slides from sections, transpose to a new key, and transpose chord charts at the same time. Anthem transposes chords itself into all 12 keys, spelled for the target key (Eb not D# in Bb), with slash chords and extensions. Search by title, lyrics, author, or CCLI number, best match first. Includes a drag-and-drop church arrangement builder that can repeat sections in any order, plus default-order and grouped-order presets. Import ProPresenter 4/5/6 XML and ProPresenter 7 `.pro` files, preserving ProPresenter slide groups and arrangements. CCLI copyright and song number appear as a small slide footer, and Settings includes a date-ranged CCLI usage report with CSV export.
- **Bible library** — import nested/array JSON or simple/meta/Zefania-style XML, or add licensed translations from API.Bible with the church's own key (looked up live); reference lookup (`John 3:16-18`, `Psalm 23`), full-text search, copyright display, and add a passage directly to a service.
- **Media library** — image/video/audio uploads, progress, server-side video transcoding to 1080p H.264, thumbnails, preview, delete protection when in use, nested folders (breadcrumbs, drag items onto a folder, rename/remove a folder with its contents), tags, type filters including PDFs, search across name/tag/folder, multi-select bulk editing, per-media usage, and video in/out trim points. Audio files can be used as looping service items, and the presenter includes a service audio playlist with selectable crossfade, fade in/out, loop, volume, next-track playback, manual ducking, and automatic ducking while video is live.
- **Presentation import** — import a PDF exported from PowerPoint, Keynote, or Google Slides as full-bleed slides, or import a `.pptx` as editable Anthem slides: text keeps its font, size, color, alignment and position; pictures, rectangles, ellipses, lines and slide backgrounds (color, gradient, picture) carry over per slide, along with slide order, speaker notes, transitions and auto-advance timings. Hidden slides are skipped. Slides with charts, SmartArt, tables or freeform art become pictures automatically when LibreOffice is installed on the server (set `SOFFICE_PATH` if it isn't in the usual place); without it they import as close as possible with a warning. Keynote can be exported to PDF.
- **Async review** — comments on a service or a specific item; resolve/reopen; service status (Draft, In review, Ready); a persisted ready checklist in the publish dialog; publish creates an immutable snapshot. Compare any published version with the current draft and restore it if needed. Create a read-only share link for people who do not have an Anthem account; links can be replaced or turned off at any time. The publish dialog shows a ready-check counter, lets the team tick off songs, slides, media, comments, and booth readiness, and records multi-person sign-offs.
- **Signage** — create signage screens in the web app, import slides designed in the service editor, and display them with the included **Anthem Signage Android TV app**. Each screen has a six-digit pairing code, a TV link, an interval, and an optional clock.
- **Presenter** — auto-load the next/saved published service on launch, watch for published changes every five seconds, download new media in the background, apply updates off air, safely stage updates while live, present offline, mirror audience outputs across multiple displays, restore outputs after display reconnect, stage window, projector test patterns, Go Live, next/previous, black, slide strip, keyboard shortcuts. A **Flow workspace** shows the whole service as grouped slides or lyrics, with single-item and full-flow layouts, an audience preview, and click-to-project navigation. Stage contents (clock, countdown, notes, chords) are configurable. Each selected display can be an **Audience** or **Clean feed** output, with its own scale, offset, and safe-area guide for projector overscan. Lower thirds, a scrolling ticker, a text logo bug, stage-only messages, and a live **Next verse** button for scripture catch-up are available while presenting. An output watchdog rebuilds crashed or unresponsive projector/stage windows.
- **Global themes and fonts** — Settings includes a theme editor for the four built-in slide themes (background, text, accent, and font) applied to newly generated song/scripture/media slides, plus custom `.ttf/.otf/.woff/.woff2` uploads that are available in the designer and cached by the presenter for offline services.
- **Administration and security** — roles, TOTP two-factor authentication, one-hour password-reset links, an audit log, a server monitoring panel with uptime/memory/storage/record counts, and one-click backup/restore. `@name` mentions create in-app notifications.
- **Integrations** — role-scoped Bearer API tokens, signed webhooks for service/media/song/comment events, Stream Deck/Companion HTTP commands and status, Web MIDI learn/mapping, and an OSC listener on UDP 9000. The presenter also sends its audience output as an NDI® source (Setup → NDI output; needs the free NDI Runtime from [ndi.video](https://ndi.video); optional clean feed and key + fill), and sends per-slide lighting cues (`/anthem/cue`, `/anthem/live`, `/anthem/black`) to a lighting console.
- **Audience and podcast** — a public `/live/<token>` page follows the presenter with current/next lyrics and lets phones vote in live polls. The booth can record a sermon from the microphone into the media library, and Settings publishes sermon audio episodes to a public podcast RSS feed.
- **Collaboration and sync** — the editor shows who is viewing a service and applies live item updates between editors, with conflict detection when two people edit the same item. Edits made while the server is unreachable are cached on the device and synced on reconnect. Administrators can also push a published service, its songs, slides, and media to another Anthem server with an API token.
- **Mobile editor** — the service editor switches between Plan, Canvas, and Design tabs on phones and tablets, with the same autosave and conflict handling.
- **Service Editor and Presentation modes** — the Windows app toggles between a Cue-style **Presentation** console and the full web **Service Editor** (for songs, scripture, slide design, and service planning) without leaving the app.
- **Media bank and plain-text slides** — drag an image or video from the media bank onto the canvas, a slide, or a service item to set backgrounds. Switch any slide deck to **Text** mode and separate slides with blank lines or `//`, with optional `[Verse 1]` labels.
- **Presentation controls** — optional global slide crossfade/cut/slide/zoom, transition duration, text size, max-line clamp, and top/middle/bottom plus left/center/right text alignment. Animated backgrounds keep playing across slides that share the same background.
- **Spotify** — connect a Spotify account, choose a playlist per service, and let the presenter start it automatically during pre-service/warm-up/post-service loops and pause it when the service starts.
- **Team devices** — two ways to follow the service. The presenter hosts a local stage page and remote-control page over the church LAN, with QR pairing; the remote controls next/previous, Go live, Black, and Stop. The server also relays a compact live state to a standalone `/stage` page, so a tablet that can reach the Anthem server gets current/next lyrics, notes, chords, key/tempo, countdown, stage messages, and layouts over a low-latency SSE stream. The `/stage` Chords tab provides a read-only chord sheet with local transposition and live-song following. Stage contents (clock, countdown, notes, chords) can be toggled from the presenter. The presenter also offers a **Clean feed** role per display that hides lower thirds, ticker, and logo for livestream or overflow capture, plus per-display scale, offset, safe-area guides, brightness/contrast/saturation/hue, tint, edge blending, and four-corner keystone warp. For Stream Deck or Bitfocus Companion, use HTTP GET commands against the presenter's remote base URL: `/api/command?key=…&type=next` (also `prev`, `go-live`, `stop`, `black`, `clear-quick`) and `/api/status?key=…` for feedback.
- **SongSelect (in the presenter)** — CCLI SongSelect opens in its own signed-in window inside Anthem Presenter; **Add this song** imports the metadata, lyrics as sections, the chords as text in one key, and the chord/lead sheet PDFs. Other keys come from Anthem's own transposition; PDFs in more keys are optional.
- **Band tablets** — `/band` gives musicians the service's songs as chord charts in the band's key and the service's order, a key picker, chart edits, and key requests to the booth, with live sync.
- **Self-hosting** — Docker image with FFmpeg; SQLite and uploads live in one `/data` volume. Admins can download a consistent backup, upload a validated restore bundle (applied on the next server restart with automatic previous-data backup), download a diagnostics JSON, and review an audit log of mutating actions; the presenter keeps a local crash log and can copy diagnostics for support.
- **Offline-first booth** — the presenter downloads a service snapshot and every media file. If the server or internet is down on Sunday, the cached service still runs.

## Quick start (development)

Requirements:

- Node.js 24+
- FFmpeg on `PATH` for video transcoding (`winget install Gyan.FFmpeg` on Windows, `brew install ffmpeg` on macOS, or use Docker)
- Optional: a second/third display for the presenter

If FFmpeg is not on `PATH`, copy `.env.example` to `.env` and set `FFMPEG_PATH` and `FFPROBE_PATH` to the executables. The Docker image includes FFmpeg.

```bash
npm install
npm run dev
```

- Web app: http://localhost:5173
- API: http://localhost:3000

On the first run there are no accounts: open the web app and it shows a one-time setup page to create the administrator (name, email, password with a strength check, church name). From the server itself no code is needed; from another computer, enter the setup code printed in the server log (also in `setup-code.txt` in the data folder). The page locks itself once the account exists.

For scripted installs, set `ANTHEM_ADMIN_EMAIL` and `ANTHEM_ADMIN_PASSWORD` before the first run to create the administrator at startup instead.

The local `data/` directory also contains a small sample service and a short test video from the build. Delete `data/` before a real install if you want a completely clean start; the next start shows the setup page again (or creates the administrator from the environment, when set).

### Presenter

The presenter has its own Electron/Vite toolchain. Install it once:

```bash
npm run install:presenter
```

Then, in another terminal:

```bash
npm run dev:presenter
```

The presenter opens a control window. Sign in with the same account, choose a service that has been published, and press **Prepare**. It downloads the snapshot and all media. Then choose the display(s) for the audience output and open the outputs. For two stacked projectors, select both displays; both receive the same slide. A hardware HDMI splitter is still the most reliable option for perfectly frame-locked stacked projection.

Keyboard: `→`/`Space` next, `←` previous, `B` black, `L` go live.

To package the presenter:

```bash
npm run package:presenter
```

The installer is written to `apps/presenter/release/`.

## Self-hosting with Docker

```bash
docker compose up -d --build
```

Open http://localhost:3000 and create the administrator on the setup page. From another computer, the page asks for the setup code shown in `docker logs anthem`.

The compose file uses a named volume (`anthem-data`) mounted at `/data`. That directory contains the SQLite database, uploaded originals, transcoded videos, and thumbnails. Back it up and you have a complete restore.

For a network-accessible install, put Anthem behind HTTPS (Caddy, nginx, or a reverse proxy) and set `PUBLIC_URL` to the public URL. `PUBLIC_URL` is used for audience links, podcast enclosures, password-reset links, signage TV links, and cloud-sync URLs, so it must be the address phones and podcast apps can reach. Do not expose the presenter's stage/remote endpoints to the public internet.

### Spotify

Create a Spotify developer app and add the redirect URI shown in **Settings → Spotify**, normally `https://your-anthem-host/api/spotify/callback`. Then either set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in the server environment or paste them into the Settings panel. Connect the account, choose the playback device, and select a playlist in each service. Spotify Premium and an open Spotify device are required by Spotify’s playback API; Anthem starts the playlist during pre-service/warm-up/post-service loops, repeats it, and pauses it when the service starts.

### Planning Center

**Settings → Planning Center** connects the church's Planning Center Services account. There are two ways:

- **Personal access token** (quickest, one church): create one at <https://api.planningcenteronline.com/personal_access_tokens> while signed in as the account Anthem should use, then paste its application ID and secret. Or set `PCO_APP_ID` and `PCO_SECRET` in the server environment.
- **OAuth app** (needed for *Sign in with Planning Center*): an Organization Administrator registers an app at <https://api.planningcenteronline.com/oauth/applications> with the redirect URI shown in Settings, normally `https://your-anthem-host/api/planning-center/callback`. Paste the client ID and secret (or set `PCO_CLIENT_ID` and `PCO_CLIENT_SECRET`), then press **Connect with Planning Center**. Anthem asks for the `services` and `people` scopes and uses PKCE; tokens stay on the server and refresh automatically.

Once connected, **Services → Import from Planning Center** picks a service type and plan, previews it, and creates an Anthem service: pre/during/post items go to the Pre-Service, Service and Post-Service sections, songs are matched to the library by CCLI number and then title, songs that are missing can be added from their Planning Center lyrics, and headers and other items become notes. The plan's team is kept with the service. A plan is imported once unless you choose to import it again.

*Sign in with Planning Center* works only for Anthem accounts linked to a Planning Center person in the connected church. People link their own account in Settings, or an administrator links team members (with suggestions by email).

## The Sunday workflow

1. **During the week** — the team signs in, adds songs/scripture/media, designs slides, comments, and marks the service Ready.
2. **Before Sunday** — publish the service. This freezes a snapshot and verifies every referenced media file is ready.
3. **At the booth** — open Anthem Presenter and sign in once. It automatically loads the saved/next published service and downloads all media. No manual Prepare click is required; the service list still allows a manual override.
4. **Sunday** — open the audience display(s) and stage, then **Go live**. The presenter no longer needs the server. If the service is published again while live, the new version downloads in the background and is staged; it applies when you go off air (or via **Apply now**).
5. **If the network is down** — open the service from the **Downloaded** tab. The local snapshot and media cache are enough. The projector and local stage keep running; the server-relayed `/stage` resumes when the network returns.
6. **Tablets** — sign in, open **Stage** in the sidebar, and leave the page open. The live tab follows the presenter; the Chords tab follows the current song in the band's key and can transpose locally. Musicians can use **Band** (`/band`) for charts in the service order.

## Architecture

```
Browser (React + Vite)
  │  HTTPS / JSON
  ▼
Fastify API ── SQLite (WAL) ── /data/media
  │
  │  published snapshot + asset manifest
  ▼
Anthem Presenter (Electron)
  ├── control window
  ├── audience output windows (one per selected display)
  ├── stage window
  ├── local service cache + media cache
  └── localhost asset server (range requests for video)
```

- `packages/shared` — types, slide defaults, song/scripture-to-slide generation, validation.
- `packages/renderer` — the single React renderer used by the web editor, previews, presenter, and outputs. It renders at a fixed 1920×1080 design space and scales to the target surface.
- `apps/server` — Fastify, `node:sqlite`, auth, media pipeline, snapshots.
- `apps/web` — React slide designer and planning UI.
- `apps/presenter` — Electron shell, local cache, output/stage windows, localhost media server.

The presenter talks to the server only for login and downloading published snapshots. Live output is driven locally by the presenter; the website never drives the projector. This is deliberate: a network problem must not take down the congregation screen.

## Data and backups

Everything is under the server's `DATA_DIR` (default `./data`, Docker `/data`):

- `anthem.db` — SQLite database (WAL mode)
- `media/` — uploaded images/videos and transcoded files
- `fonts/` — custom font uploads
- `song-files/` — SongSelect PDFs and chord charts
- `tmp/` — upload staging

Administrators can download a consistent zip from **Settings → Self-hosting → Download complete backup**. It contains a SQLite snapshot of `anthem.db` and the `media/`, `fonts/` and `song-files/` folders, and restores from the same page (applied on the next restart). For a cold backup or restore, stop the server and copy or replace the whole directory. See [docs/DISASTER_RECOVERY.md](docs/DISASTER_RECOVERY.md) for restoring and what to do if something fails on a Sunday.

## Security notes

- Anthem is designed for a trusted church network. Put the web app behind HTTPS if it is reachable outside the LAN.
- The server uses `HttpOnly`, `SameSite=Strict` session cookies for the web app and bearer tokens for the presenter.
- There is no default password. Until the administrator exists, `/setup` only works from the server itself or with the one-time setup code from the server log, so set up before exposing the server.
- There is no SMTP email delivery; an administrator creates accounts and shares a temporary password or a one-hour reset link privately.
- Upload limits default to 2 GiB. Set `MAX_UPLOAD_BYTES` to change it.
- FFmpeg runs as a child process on uploads. Only trusted editors can upload media.

## Current limitations / next milestones

- **Bible import** supports nested/array JSON, simple XML, meta XML, and Zefania-style XML. API.Bible translations are looked up live with the church's own key (set on the Bible page or with `API_BIBLE_KEY`). Only import translations you are licensed to use; the app stores and displays the copyright notice.
- **ProPresenter import** uses the MIT-licensed `propresenter-parser` package. ProPresenter 4/5/6 XML and ProPresenter 7 `.pro` files are supported for song lyrics and arrangements.
- **Live co-editing merges per property, not per character.** Editors see each other (initials avatars, who is on which item and slide, selected elements outlined) and changes merge automatically when they touch different slides, elements or properties. Two people typing in the same text box at the same moment still end with one version (the editor says so).
- **No SDI or Planning Center.** SongSelect import runs only in the presenter's embedded SongSelect window (signed in with the church's own CCLI account); official SongSelect/CCLI API access requires partner credentials. PowerPoint import rebuilds slides as editable elements but not animations, charts or SmartArt (those slides become pictures when LibreOffice is installed); Keynote can be exported to PDF. Audio supports tracks, playlists, crossfade, fades, loop, volume, ducking, and per-video trim. Spotify playlists are supported through an admin-connected Spotify account and an open Spotify device.
- **Alpha and keying are supported in the browser path:** ProRes/HEVC sources transcode to H.264, alpha sources become VP9/WebM, and image/video elements offer chroma keying. 4:4:4 color fidelity is still limited by Chromium playback.
- **Presenter packaging** uses electron-builder and includes the Anthem icon, but has not been signed for Windows SmartScreen or notarized for macOS.
- **The presenter uses Electron** because the full slide designer and the projector output share one renderer. This is the deliberate trade-off: one WYSIWYG renderer, more memory than a native renderer. The output is still local and isolated from the web server.

## NDI

NDI® is a registered trademark of Vizrt NDI AB. Anthem does not include any part of the NDI SDK: the presenter loads the NDI Runtime that the user installs from [ndi.video](https://ndi.video), and NDI output stays off when it is missing.

## Open source

Anthem is licensed under the GNU Affero General Public License v3.0. See `LICENSE`.

## Microsoft Store

Anthem Presenter and Anthem Server are being prepared for Microsoft Store distribution. Until the listings are published, Windows installers remain available from [GitHub Releases](https://github.com/ProbablyModded/anthem/releases). The server PC must stay signed in while other computers use Anthem. On the first server launch, allow the Windows Firewall prompt so devices on the church network can connect. FFmpeg is a separate install for video thumbnails and transcoding: `winget install Gyan.FFmpeg`.
