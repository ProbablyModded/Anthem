# Anthem — Build Plan

**Product:** self-hosted worship planning, full slide design, and Sunday presentation for one church.
**Principles:** local-first presentation, cloud/web preparation, one renderer, async collaboration, no Sunday dependency on the network.

## Where things stand (21 November 2026)

**Done:** Milestones 1 and 4 are complete, Milestone 3 is complete apart from external integrations, and most of Milestone 2 is done. A November code review of the Windows presenter found real Sunday-safety bugs, and those have now been fixed in the source (see "Windows presenter hardening" below).

**In progress:** the presenter fixes are written and typecheck, but they have only been tried against a stubbed Electron. They still need a rebuild (`npm run build` in `apps/presenter`, which also builds the bundled web editor), a new installer, and a real pass on the booth PC with two projectors. The changes are not committed to git yet. The `Anthem Presenter Setup 0.1.0.exe` in `apps/presenter/release` predates these fixes.

**Remaining before v1:** Android TV signage reconnect and boot reliability, automated presenter tests, integration and end-to-end tests, a Docker build check, installer signing, and the operations work in Milestone 5. Everything else left is external or hardware-bound (NDI/SDI, SongSelect, API.Bible keys, a code-signing certificate).

## Architecture decisions

- **Monorepo:** TypeScript everywhere so the slide renderer is shared by the web designer and the projector output.
- **Server:** Fastify + `node:sqlite` + filesystem media + FFmpeg. Single church, no multi-tenancy. Docker images include FFmpeg.
- **Web:** React + Vite. Full slide designer with a fixed 1920×1080 coordinate system.
- **Presenter:** Electron. Local SQLite-free cache (JSON snapshot + files), output/stage windows, localhost asset server for range requests.
- **Collaboration:** asynchronous with service versioning, item-level conflict detection, comments, approvals, and immutable publish snapshots. No real-time CRDT for v1.
- **Output:** mirrored multi-display output. Hardware HDMI splitter remains the recommended frame-lock solution for stacked projectors.

## Milestone 1 — Working vertical slice (complete)

- [x] Monorepo, shared types, slide schema, defaults, validation.
- [x] Shared React slide renderer with text auto-fit, images, shapes, video backgrounds, outlines, shadows.
- [x] Fastify server: health, auth, users, songs, media, services, comments, snapshots, settings.
- [x] SQLite schema with WAL, migrations, first-run administrator, backups via `/data`.
- [x] Session cookies for web + bearer sessions for presenter.
- [x] Media upload, 1080p H.264 transcode, thumbnails, range requests.
- [x] Published snapshots containing service, items, media, church name.
- [x] Web: login, dashboard, songs, media, team, settings.
- [x] Web: service plan, add song/scripture/media/blank/note items.
- [x] Web: full slide canvas (drag/resize/select), text/image/shape inspector, backgrounds, themes, undo/redo, autosave.
- [x] Web: comments, status, publish, conflict banner.
- [x] Presenter: login, service list, sync/cache, offline cached service.
- [x] Presenter: audience outputs on selected displays, mirrored output, stage window, Go Live/black/next/prev.
- [x] Presenter: localhost asset server with byte-range video serving.
- [x] Dockerfile, docker-compose, README, plan, license.

## Milestone 2 — Make it trustworthy (mostly done)

- [x] Unit tests for slide generation, sanitization, Bible reference parsing, Bible import formats, and password hashing (`npm test`).
- [x] Integration tests for auth, service conflicts, and snapshot integrity (`apps/server/src/integration.test.ts`: a real server on a temporary data folder; setup lock, sign-in, roles, sign-out, stale-save 409, immutable and versioned snapshots, missing-media publish block).
- [x] Manual end-to-end flow verified: create service → design slides → publish → presenter sync → output + stage, including video background and offline cached load.
- [x] Automated end-to-end test for that same flow (2026-12-02): `apps/server/src/end-to-end.test.ts` plans a service (song with chords, image background) on a real server, publishes it, downloads it with the presenter's own download code into an offline cache, checks it with the server stopped, picks up a republish (reusing cached files) and keeps the previous copy when a download fails. Output windows themselves are still checked by hand.
- [x] Presenter: auto-recover output and stage windows after display hot-plug; renderer crash reload.
- [x] Presenter: projector alignment/test patterns (grid, focus, color bars).
- [x] Service flow: Pre-service/Warm-up/Service/Post-service sections, Start flow, countdown, automatic service-time transition, pre/post loops, and Quick Screen.
- [x] Browser stage and phone remote over the local network, with an access key, pairing QR codes, stage layouts, and stage messages; stage/remote survive without internet.
- [x] Lower thirds, stage-only messages, and Next Verse live scripture catch-up in the presenter.
- [x] CCLI copyright footer on song slides, publish-time usage logging, and a CSV usage report.
- [x] PDF presentation import from PowerPoint/Keynote/Google Slides.
- [x] Read-only share links for review without an account.
- [x] Published-version history with restore-to-draft, version comparison, duplicate service, and reusable service templates.
- [x] One-click administrator backup download (consistent SQLite snapshot + media).
- [x] Per-section chord charts, song key transposition, and stage display of key, tempo, and chords.
- [x] Server-relayed tablet stage monitor.
  - Presenter pushes compact live state to the server; tablets receive it over authenticated SSE.
  - Standalone `/stage` page with current/next lyrics, notes, chords, key/tempo, stage messages, overlays, live/off-air, reconnect and presenter-idle handling.
  - Existing presenter-hosted LAN stage remains the offline fallback.
- [x] Tablet chord-sheet view on `/stage`.
  - Browse songs, read sectioned chord charts and lyrics, and transpose locally without saving.
  - Auto-follow the current live song, with manual song selection still available.
- [x] Scrolling ticker, text logo bug, and operator stage messages.
- [x] Audience/Clean feed role and per-display scale/offset/safe-area profiles.
- [x] Stage content toggles for clock, countdown, notes, and chords across stage window and `/stage` tablet view.
- [x] Output watchdog that rebuilds crashed or unresponsive projector/stage windows (now reconciles per display, so one unplugged projector no longer rebuilds the others).
- [x] Persisted per-service ready checklist in the publish dialog.
- [x] Editor overflow warnings for text that still does not fit its box.
- [x] Shift-click multi-selection with group/ungroup, multi-drag, align/distribute, visible grid, snap-to-grid, and smart element guides.
- [x] Global slide-theme editor.
- [x] Validated restore-bundle upload applied on server restart.
- [x] Presenter service audio playlist with true crossfade (selectable duration/off), fades, loop, volume, and next-track playback.
- [x] PPTX text import and multi-person service sign-off.
- [x] Reusable service templates and weekly repeat creation.
- [x] Lobby/digital-signage screens with a web manager, slide import, pairing codes, and an Android TV app (reconnect/boot reliability still open, see below).
- [x] Fade, cut, slide, and zoom slide transitions.
- [x] Dynamic text variables for clock, date, service/item/slide names, slide numbers, and countdown.
- [x] Media tags, folders, folder/tag/name search, and per-media usage view.
- [x] Administrator audit log for mutating API actions.
- [x] Stream Deck/Companion HTTP command and status endpoints.
- [x] Server diagnostics download and presenter crash-log/copy-diagnostics support.
- [x] Published-version comparison against the current draft.
- [x] Presenter Flow workspace with grouped slides/lyrics, single-item/full-flow layouts, audience preview, and click-to-project navigation.
- [x] Stage content toggles and per-display scale/offset/safe-area profiles.
- [x] Multi-select/group/align/distribute, multi-drag, grid and snap-to-grid.
- [x] Presenter: auto-load the saved/next published service on launch, watch published versions every 5 seconds, download changes in the background, apply off-air, and stage while live.
- [x] Presenter: cached service list, manual load, and published-version watching.
- [x] Server: backup endpoint/download and staged restore UI.
- [x] Server: audit log for publish/delete/user changes.
- [x] Web: responsive read-only review, stage, signage, and remote views.
- [x] Empty-state guidance and in-app help for first-time volunteers.
- [x] Verify video upload/transcode/playback with FFmpeg on Windows.
- [ ] Verify `docker compose build` and a container run on a host with Docker Desktop running.
- [ ] Rebuild the presenter installer with the November fixes (current 0.1.0 installer predates them).
- [ ] Build and sign presenter installers (installer is built and branded; signing needs a certificate).

### Windows presenter hardening (November 2026 review)

Fixed in source, typechecks pass, not yet verified on real hardware:

- [x] Video sound: output videos are no longer hard-coded muted. Sound plays on one chosen output, with loop, pause and restart controls.
- [x] Projector unplug: outputs are reconciled per display instead of all being rebuilt every five seconds.
- [x] Crash recovery: the main process keeps the live state and service, so a reloaded control window restores it and the audience does not go black.
- [x] Black hides quick screens, Next Verse and the countdown too.
- [x] Quit-while-live confirmation and a single-instance lock.
- [x] Sermon recordings are written to disk as they record and can be uploaded later.
- [x] Auto service selection no longer always prefers the last-used service, and uses local dates.
- [x] Remote/web URLs and access key stay the same across restarts; sync reports per-file errors, retries, and writes the cache atomically.
- [x] Presenter colors match the web app palette.
- [x] Service Editor embeds the real web editor (same build as the server) through a local proxy, with Library, Bible, Signage, Stage display, Team and Settings reachable.
- [x] Audience panel in the presenter: create polls, show the join link, push poll and result slides, close the poll.

Still to do:

- [ ] Rebuild and run the presenter on the booth PC with two projectors: unplug/replug, crash-reload, video sound, Black over a quick screen, recording upload.
- [x] Commit the November presenter changes to git (pushed to ProbablyModded/Anthem main).
- [x] Automated tests for the presenter main process (2026-12-02): the main process's decisions live in `apps/presenter/electron/presenter-core.cjs` (output reconcile on plug/unplug, crash and settings changes; operator window rescue; offline cache links and pruning; atomic writes; pending sermon recordings; OSC encoding) and run in `npm test`. Live-state restore after a renderer reload is still checked by hand.
- [ ] Android TV signage app: reliable reconnect after network loss and start on boot.

## Milestone 3 — Content and migration

- [x] ProPresenter 4/5/6 XML and 7 `.pro` song import, preserving groups and arrangements.
- [x] Drag-and-drop church arrangement builder with repeated sections and default/grouped presets.
- [x] Bible importer for nested/array JSON, simple XML, meta XML, and Zefania-style XML; reference parser; full-text search.
- [x] Bible lookup and “add passage to service” in the service editor.
- [x] API.Bible integration with the church's own key (2026-12-02): an administrator saves the key on the Bible page (checked with API.Bible first; or set `API_BIBLE_KEY`), editors add translations from the key's plan, and lookup, chapters, search and add-to-service work as for imported Bibles. Verses are fetched live (cached in memory for 15 minutes, never stored), each view is reported to API.Bible's Fair Use system, and the key never reaches the browser. Additional licensed file formats are still open.
- [x] CCLI fields, copyright footer, usage report/export.
- [x] PowerPoint/PDF import for sermon slides (PPTX text, PDF images; full visual fidelity needs a native converter).
- [ ] SongSelect import where the church has a license (blocked on partner API credentials).
- [x] Media library organization and search (2026-11-30):
  - Nested folders ("Backgrounds/Christmas"): breadcrumb navigation, subfolder chips with counts that include subfolders, drag items (or the whole selection) onto a folder to move them, rename or remove a folder with everything inside it, and bulk move/tag/delete.
  - Tags on media items, with filtering by tag and type (image, video, audio, PDF, other).
  - Search matches name, tags and folder (every word); sorting by name, date added, type, size and length.
  - The service editor's media bank (also the presenter's Service Editor mode) filters by folder, tag and the same search.
- [x] Song library search (2026-11-30): the Songs page and the service editor's Add song search title, lyrics, author and CCLI number, forgiving about case, accents and punctuation, best match first. Lyric matches show the section and line that matched.

## Milestone 4 — Presentation depth

- [x] PDF slide import.
- [x] Lower thirds, logo bug, ticker, announcement loops, and lobby signage.
- [x] Countdown to service and pre-service/warm-up/post-service sections.
- [x] Per-output styling: room vs livestream/clean feed, color/tint, edge blend, and keystone warp.
- [x] Stage layouts and messages.
- [ ] NDI output (external SDK/hardware).
- [x] MIDI/OSC and Stream Deck.
- [ ] Alpha video/motion backgrounds (native video pipeline required).
- [x] Projector alignment test patterns and per-display transform.
- [x] Edge blending and four-corner keystone warp.
- [x] Custom fonts, image adjustments/crops/gradients/blend modes, and element entrance animations.
- [x] Audio ducking, video trim points, API tokens, signed webhooks, TOTP 2FA, reset links, presence, and monitoring.
- [x] Public audience lyrics and live polls.
- [x] ProRes/HEVC input, alpha WebM output, and chroma keying.
- [x] Booth sermon recording, podcast RSS publishing, and feed sharing.
- [x] OSC lighting cues from the presenter.
- [x] Mobile editor tabs and offline draft sync. Cold reload offline (2026-12-02): a service worker (`apps/web/public/sw.js`) keeps the app shell, built assets, thumbnails and fonts; sign-in falls back to the last user when the server can't be reached (not on a 401); the home page lists services saved on the device. Needs HTTPS or localhost.
- [x] Server-to-server cloud sync for published services and media.
- [x] Real-time presence and live item updates between editors.
- [x] Cue-style Presentation mode and in-app Service Editor mode in the Windows presenter.
- [x] Media bank with drag-to-slide, drag-to-filmstrip, and drag-to-service-item backgrounds.
- [x] Plain-text slide editor with blank-line and `//` slide separators.
- [x] Consistent animated backgrounds across consecutive slides.
- [x] Optional presentation layout overrides: crossfade/cut/slide/zoom, duration, text scale, line clamp, and alignment.
- [x] Spotify OAuth, per-service playlist selection, and automatic pre/post-service playback.
- [x] Multi-user realtime editing (Google Docs style) in the service editor (2026-12-02):
  - Everyone on the service shows at the top as their first and last initials in a colored circle (the color is fixed per person).
  - Where each person is working: their avatar on the item in the service order and on the slide in the filmstrip, and the text box or element they have selected outlined in their color with their name.
  - Edits merge instead of conflicting: a three-way merge (`packages/shared/src/merge.ts`) keeps both people's changes when they touch different slides, elements or properties; only the very same property changed by both keeps the local value, with a note. Applies to live updates while you have unsaved changes and to a save that lands after someone else's.
  - No Publish step: live sync publishes saved changes automatically; with "Require sign-off" on, changes wait for a sign-off before reaching presenters.
  - Not character-level: two people typing in the same text box at once still end with one person's text (with a note).
- [x] First-run admin sign-up (2026-11-30; replaces the seeded default admin `admin@anthem.local` / `changeme-please`):
  - A fresh install has no accounts. The first visit to the web app goes to `/setup`: church name, your name, email, and a password with a strength meter (at least 10 characters). It signs you in when done.
  - The page and `POST /api/setup` lock themselves for good once any account exists; existing installs never see it.
  - From the server itself (localhost, not through a proxy) no code is needed. From anywhere else the page needs the one-time setup code, printed in the server log and written to `DATA_DIR/setup-code.txt` (deleted once set up; ten wrong guesses issue a new code).
  - The Windows server app opens the setup page on first launch and has "Show setup code…" in its tray menu until setup is done.
  - Scripted installs can still set `ANTHEM_ADMIN_EMAIL` / `ANTHEM_ADMIN_PASSWORD` to create the admin at startup. Docker no longer defaults to a known password.
- [ ] Multi-church support (church selector):
  - For when more than one church meets in the same building and shares one Anthem server.
  - Each church is managed separately under a church ID on the same server: its own media, songs, Bibles, services, templates, settings and logins.
  - Server: logins are scoped to a church ID, and all data is partitioned per church.
  - Presenter: a church selector (at sign-in, or switchable later) so the operator picks which church's library and services to use.
- [ ] Built-in updater:
  - The installed presenter and the Windows server app check for new releases and install them from within the app: e.g. electron-updater for the presenter; the server tray app downloads and runs the new installer, then restarts the server.
  - Releases are on GitHub Releases and the repo is private, so update checks need a public release feed, an access token, or a separate update host.
  - The installers are unsigned: code signing matters for SmartScreen warnings and for checking update integrity.
  - The server installer is large (~1.2 GB): consider delta or partial updates.
  - Never update mid-service, and back up the database before server updates that include migrations.
- [ ] CCLI song import (scraper):
  - Goal: pull song lyrics and metadata (title, authors, CCLI number, copyright, keys, arrangement) from CCLI SongSelect into the song library.
  - Scraping SongSelect likely conflicts with CCLI's terms of use, so the preferred route is an official API or partnership: see [CCLI_PARTNERSHIP.md](CCLI_PARTNERSHIP.md) and [CCLI_OUTREACH_EMAIL.md](CCLI_OUTREACH_EMAIL.md).
  - Safer interim option: import the files a licensed user downloads from SongSelect themselves. Built (2026-11-30): Settings → Import and the Songs page's SongSelect dialog import SongSelect .usr and lyrics .txt, ChordPro (.cho/.chordpro, inline [G] chords become the chord chart) and chord-over-lyrics text, several files at once. A song already in the library with the same CCLI number gets its missing chords, key, tempo, author and copyright filled in instead of a duplicate.
  - Show the CCLI license number and song copyright on slides, and report song usage to CCLI.
  - Built (2026-11-29): SongSelect in the presenter (music-note button in the top bar).
    - CCLI's own site runs in an embedded browser (isolated, sandboxed, sign-in kept in its own session), with an Anthem toolbar.
    - "Add this song" works on an open song page (detected on normal and in-page navigation; songselect.ccli.com only, one song per click). It imports the metadata, the lyrics as structured sections, the lyrics page's own download, and the chord and lead PDFs in the default key or a key picked in the dropdown.
    - "Imported songs" → "PDF in another key…" fetches more PDFs later through the stored page URLs; downloaded keys show as present.
    - Each song keeps its CCLI ID, page URLs, offered keys and attribution in songs.source (migration v22). Files are stored unmodified under song-files/{CCLI}/{resource}/{key}/ on the server.
    - Pages are driven only by reading and clicking the rendered page. All selectors live in apps/presenter/electron/songselect-adapter.cjs. No internal routes are called, and no download URLs are stored or reused.
    - One download at a time with pauses. Existing files are skipped, so a re-run resumes. A verification or limit page stops the import and says what was not imported. Lyric text is never logged.
    - Checked against the real site (2026-11-29/30): the song page, the lyrics page structure and the chord sheet's "Transpose Key" and "Export" buttons. Still unverified: what's inside those two menus, key switching, and download limits. When a step fails, the presenter's songselect.log records the page structure and the open menus.
    - Chords are also read as text from the chord sheet in the song's default key, and the web Songs page shows them in any key (view only; the saved chords stay in the original key).
    - Built-in transposition (2026-11-30): the import reads the chord chart once, in the picked or default key, and Anthem shows it in all 12 keys itself (Songs key bar, presenter stage display and tablet stage, /band). Spelling follows the target key by scale step (Eb not D# in Bb, G#m not Abm in E, borrowed bVII stays flat), slash chords, extensions, (add9)/(maj7), bar lines and N.C. are handled, and chords stay over their lyric. "Get another key…" is now "PDF in another key…" and only downloads the printable PDF (optional).
- [ ] SongSelect import on the server:
  - Today the presenter's embedded SongSelect browser is the only way to import; the server and the web app have no SongSelect browser session (the web Songs page sends people to the presenter).
  - Options to weigh:
    - An official CCLI API or partnership: the preferred route. See [CCLI_PARTNERSHIP.md](CCLI_PARTNERSHIP.md).
    - A server-side headless browser session. This raises the same terms-of-use questions, plus storing and refreshing a CCLI sign-in on the server.
    - Importing the files a licensed user downloads themselves (SongSelect .usr / .txt / ChordPro), uploaded through the web app: built (2026-11-30), see above. PDFs are not read.

## Milestone 5 — Operations

- [ ] Installer for the server (Docker is the first path).
- [ ] Update/rollback workflow for server and presenter.
- [x] Diagnostics bundle (logs, schema version, recent errors).
- [x] Metrics/health and monitoring page.
- [x] Restore drill and documented disaster recovery (2026-12-02): [docs/DISASTER_RECOVERY.md](docs/DISASTER_RECOVERY.md), and `apps/server/src/restore-drill.test.ts` runs backup → restore on a fresh server → restart → verify in `npm test`. Fixed along the way: a backup taken before any upload couldn't be restored, and backups now include custom fonts and SongSelect files.
- [ ] Multi-campus/room support only if the church actually needs it.
- [x] Housekeeping: removed the duplicate `FEATURE_GAPS.7z` and refreshed the README (setup page, SongSelect, band tablets, transposition, media folders, song search).

## Definition of done for v1

- Three consecutive Sunday services with no crash, no lost data, and no unexpected output takeover.
- A new volunteer can prepare and present after 30 minutes of training.
- Unplugging a projector and reconnecting it does not blank the other output.
- A power cut never loses the published service or the local media cache.
- A network outage after preparation does not affect the presentation.
- A published service always has every referenced media file verified locally before “Ready.”

## Deliberate non-goals for v1

Real-time co-editing, multi-tenant SaaS billing, mobile native apps, cloud media library, AI features, plugin marketplace, and a general-purpose slide editor beyond worship needs.
