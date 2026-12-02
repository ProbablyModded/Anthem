# Anthem — Feature Gaps vs. Commercial and Open-Source Worship Software

This is a backlog, not a promise to build everything. “Seen in” lists representative products, not every product that has the feature. Current Anthem has service planning with pre/warm-up/service/post sections, a full browser slide designer, songs/media/Bible libraries, ProPresenter song and PDF presentation import, video transcoding, comments/status/publish snapshots with version history, read-only share links, mirrored audience outputs, stage layouts/messages and phone remote, countdown/service-flow automation, lower thirds, Next Verse, quick screens, CCLI usage reporting, offline presenter caching, presenter auto-sync of published services, projector test patterns, display hot-plug recovery, and one-click administrator backups.

Priority key:

- **P0** — next for a Sunday-ready one-church install
- **P1** — important, but not blocking the first real services
- **P2** — nice to have / larger integration
- **P3** — probably not worth building for this church
- **P5** — far future / not planned for this church

## Windows presenter audit (November 2026)

An earlier version of this file claimed no open P0/P1/P2 items. A code review of the presenter found real gaps, and these have been addressed in the presenter source (needs a rebuild and a real-hardware pass on the booth PC before relying on it):

- **Video sound:** output videos were hard-coded muted. Sound now plays on one output only (the sound output), with loop, pause and restart controls.
- **Projector unplug:** outputs are reconciled per display instead of all being rebuilt every few seconds.
- **Crash recovery:** the main process now keeps the live state (including the service), so a reloaded control window restores it and the audience does not go black.
- **Black** now hides quick screens too.
- **Safety:** quit-while-live confirmation, single-instance lock, sermon recordings written to disk and uploadable later.
- **Service selection** no longer always prefers the last-used service, and uses local dates.
- **Remote/web URLs and key** are stable across restarts. Sync reports per-file errors, retries, and writes the cache atomically.
- **Service Editor:** the presenter embeds the real web editor (same build as the server) through a local proxy, so it is a 1:1 copy. Library, Bible, Signage, Stage display, Team and Settings are reachable.
- **Audience interaction:** an Audience panel in the presenter creates polls, shows the join link, pushes poll and result slides to the screens, and closes the poll.
- **Colors** now match the web app palette.

- **Proclaim parity additions:** alert banner for nursery calls and urgent notices (presenter Alert button, auto-clears), printable run sheet (Print button in the service editor), per-slide auto-advance (set in the slide inspector, honored by the presenter), and audience prayer requests, connection cards and questions (public form on the phone page, inbox with mark-handled, show-on-screen, and CSV export, in both the presenter and web editor).
- **Logo screen** is now a full-screen image, with the corner text mark kept as a fallback.

Still open: Android TV wrapper reconnect/boot reliability, and automated tests for the presenter main process.

## Latest P0/P1 progress

**Completed this round:** server-relayed tablet stage, tablet chord sheets with local transposition, scrolling ticker, text logo bug, clean-feed output role, per-display scale/offset/safe-area profiles, stage content toggles, persisted ready checklist and team sign-off, output watchdog, editor overflow warnings, published-version comparison, server diagnostics download, presenter crash-log/copy-diagnostics support, Flow workspace, shift-click multi-select/group/align/distribute, multi-drag, grid and snap-to-grid, smart alignment guides, global slide-theme editor, restore-bundle UI, presenter audio playlist with selectable crossfade and fades, dynamic text variables, lobby signage, slide transitions, PPTX text import, reusable service templates and weekly repeats, media tags/folders/bulk edit/usage, Stream Deck/Companion HTTP commands, custom font uploads with presenter caching, image crop/adjustments/gradients/blend modes, element entrance animations, output color/tint/edge-blend/corner-warp profiles, audio ducking, video trim points, Web MIDI and OSC control, API tokens, signed webhooks, in-app mention notifications, presence and live item updates, TOTP two-factor authentication, one-hour reset links, server monitoring, an expanded administrator audit log, public audience lyrics and polls, chroma keying and alpha video support, booth sermon recording, podcast RSS publishing, OSC lighting cues, mobile editor tabs, offline draft sync, server-to-server cloud sync, Cue-style Presentation/Service Editor modes, media-bank drag-to-slide/group backgrounds, plain-text slide editing, consistent animated backgrounds, presentation layout overrides, and Spotify pre/post-service playlists.

**No open P0/P1/P2 items remain that are appropriate for this one-church build.** What is left is external or hardware-bound: NDI/SDI output, a signed installer/auto-update, frame-locked stacked projectors through a hardware splitter, full-fidelity PowerPoint/Keynote import, SongSelect/CCLI API credentials, Spotify, and a virtual camera driver.

**Blocked by hardware, certificates, or external services:** NDI and SDI/DeckLink output (native SDK/hardware), signed installers and auto-update (code-signing certificate + release host), frame-locked stacked projectors (hardware splitter is the reliable path), direct PPTX/KEY import (native converter; PDF import is the supported path), SongSelect/CCLI import (licensed API credentials).

## 1. Live service flow

| Gap | Seen in | Anthem today | Priority |
|---|---|---|---|
| Pre-service loop, warm-up, service, post-service loop with automatic start by service time | Proclaim, FreeShow, ProPresenter | **Done:** item sections, Start flow, pre/post loops, automatic service-time transition | Done |
| Countdown to service | EasyWorship, ProPresenter, FreeShow | **Done:** output overlay and stage countdown | Done |
| Quick Screen / spontaneous slide during service | Proclaim, EasyWorship | **Done:** presenter quick-screen message | Done |
| Next Verse / live scripture catch-up when the pastor keeps reading | Proclaim, ProPresenter | **Done:** presenter fetches the next verse and shows it as a quick screen | Done |
| Server-relayed tablet stage monitor with low-latency sync, current/next notes, chords, stage messages, and live state | ProPresenter, Proclaim, FreeShow | **Done:** presenter pushes compact live state to the server, tablets receive it over authenticated SSE at `/stage`, with reconnect/stale handling, notes, chords, key/tempo, layouts, overlays, and stage messages | Done |
| Lower thirds, logo bug, ticker, operator messages, overlays | ProPresenter, FreeShow, ChurchPresenter | **Done:** audience lower third, scrolling ticker, text logo bug, and stage-only operator message | Done |
| Announcement loop / lobby and digital-signage screens | Proclaim, ProPresenter, ChurchPresenter | **Done:** web Signage manager with screen creation, slide import, six-digit TV pairing, and a fullscreen Android TV app; legacy `/signage/:shareToken` links still work | Done |
| Multiple output roles: room, clean livestream, overflow, confidence | ProPresenter, FreeShow, Proclaim | **Done:** each selected display can be Audience or Clean feed; extra displays can serve overflow; stage/confidence windows are separate | Done |
| Per-output styles and profiles | ProPresenter, FreeShow | **Done:** per-display Audience/Clean role, scale/offset/safe-area, brightness/contrast/saturation/hue, tint, edge blend, and four-corner keystone warp | Done |
| Stage layout editor, multiple layouts, service order, chord charts, stage messages | ProPresenter, FreeShow, Quelea | **Done:** current-only/next-only/current+next layouts, contents toggles, stage messages, song key/tempo, and chords | Done |
| Browser/phone stage display and remote control with QR pairing | FreeShow, OpenLP, Proclaim, Quelea | **Done:** presenter-hosted LAN stage + remote with access key/QR codes, plus server-relayed `/stage` for tablets; stage layouts, stage messages, notes, chords | Done |
| Audience interaction, polls, lyrics to phones | Proclaim Signals, Quelea | **Done:** public `/live/<token>` page with live current/next lyrics over SSE, live polls with voting and results, and a presenter/planner audience link | Done |
| Confidence monitor for the speaker, also accessible by paired tablet or phone | ProPresenter, Proclaim | **Done:** stage window and tablet browser stage | Done |

## 2. Planning, songs, and scripture

| Gap | Seen in | Anthem today | Priority |
|---|---|---|---|
| Built-in Bible translations, reference parser, search | ProPresenter, EasyWorship, OpenLP, Quelea, FreeShow | **Done:** import, reference lookup, full-text search | Done |
| Bible import formats and API.Bible / licensed translations, `.xml` import | FreeShow, OpenLP, Quelea | **Done:** nested/array JSON, simple XML, meta XML, Zefania-style XML, and API.Bible lookups with the church's own key | Done |
| SongSelect / CCLI import | EasyWorship, ProPresenter, Quelea | **External:** requires licensed SongSelect/CCLI API credentials; the CCLI report/CSV and copyright footer are built | Blocked (external) |
| CCLI copyright footer and usage reporting | EasyWorship, ProPresenter | **Done:** copyright/CCLI footer on song slides, publish-time usage log, date-ranged report and CSV export in Settings | Done |
| ProPresenter song import | FreeShow, ProPresenter | **Done:** ProPresenter 4/5/6 XML and 7 `.pro`, with groups and arrangements | Done |
| PowerPoint, PDF, Keynote, and ProPresenter presentation import | ProPresenter, EasyWorship, OpenLP, Proclaim | **Done / partial:** PDF image import and PPTX text import; Keynote through PDF export; full PPTX visual fidelity and direct KEY parsing need a native converter | External (native) |
| Song arrangements, transposition, chord charts (accessible by tablet and confidence monitor) | Quelea, FreeShow, ProPresenter | **Done:** arrangement repeats, ProPresenter arrangement import, section chord charts, key transposition, stage key/tempo/chords, and a `/stage` Chords tab with local transposition and live-song following | Done |
| Service templates and recurring services | ProPresenter, Proclaim | **Done:** save a service as a template, start from a template, duplicate services, and create weekly repeats | Done |
| Sermon notes and speaker notes attached to service items | ProPresenter, Proclaim | **Done:** item and slide notes are editable and shown on the stage window, web stage, and tablet stage | Done |
| Imported chord/lyric metadata from Planning Center or SongSelect | Proclaim, ProPresenter | **External:** both services require partner credentials; local chord charts and ProPresenter import are built | Blocked (external) |
| Worship team can access chords by tablet and re-order songs or sections | Quelea, FreeShow, ProPresenter | **Done:** chord view with local transposition, drag-and-drop arrangement builder, templates, and published-change sync. The presenter follows the planned order; in-service reordering is intentionally not allowed. | Done |

## 3. Slide design and media

| Gap | Seen in | Anthem today | Priority |
|---|---|---|---|
| Multi-select, group/ungroup, align/distribute, grid, snapping guides | ProPresenter, FreeShow | **Done:** Shift-click multi-select, group/ungroup, multi-element drag, align edges/centers, distribute horizontally/vertically, visible grid, snap-to-grid, center snap, and live smart guides between elements | Done |
| Element lock/unlock UI | ProPresenter | **Done:** inspector lock toggle; locked elements ignore drag and resize | Done |
| Masks, crops, image adjustments, gradients, blend modes, background blur | ProPresenter, FreeShow | **Done:** image crop, brightness/contrast/saturation/hue/blur/grayscale, circle/rounded masks, gradient backgrounds, blend modes, and per-element opacity | Done |
| Advanced transitions and element animations | ProPresenter, FreeShow | **Done:** fade, cut, slide, and zoom slide transitions plus per-element fade/slide/zoom entrance animations with duration and delay | Done |
| Custom font upload and font management | ProPresenter, FreeShow | **Done:** upload `.ttf/.otf/.woff/.woff2` in Settings, use in the designer, and cache for offline presenter services | Done |
| Audio playback, playlists, fades, ducking | ProPresenter, EasyWorship, FreeShow | **Done:** service audio playlist, selectable crossfade, fade in/out, loop, volume, next-track playback, manual duck, automatic ducking while video is live, and a selectable duck level | Done |
| Video trim/in-out points and video playlists | ProPresenter, FreeShow | **Done:** per-video in/out trim points are saved with media and honored by the editor and presenter; video items are part of the service plan | Done |
| Alpha video, ProRes, HEVC, WebM alpha, keying | ProPresenter, FreeShow | **Done / partial:** ProRes/HEVC inputs transcode to H.264, alpha sources become VP9/WebM, and image/video elements support chroma keying; 4:4:4 color fidelity is still limited by browser playback | Done / partial |
| Media tags, folders, bulk edit, usage view | OpenLP, FreeShow, ProPresenter | **Done:** tags, folders, folder/tag/name search, per-media usage, multi-select bulk edit/delete, upload, and delete protection | Done |
| Optimized image thumbnails and preview derivatives | Most mature tools | **Done:** uploads generate 640px JPEG thumbnails when FFmpeg is available; originals remain the fallback | Done |
| Dynamic text variables (clock, countdown, song title, service item) | ProPresenter, FreeShow | **Done:** `{{clock}}`, `{{date}}`, `{{service}}`, `{{item}}`, `{{slide}}`, `{{index}}`, `{{total}}`, and `{{countdown}}` update on output, stage, tablet, signage, flow, and editor canvas | Done |
| Slide groups, arrangements, reflow | ProPresenter | **Done:** song arrangements with repeats, element groups, and auto-fit text reflow. Free-form slide-group reflow is not planned for this church. | Done |
| Global theme/template editor, not just per-slide styling | ProPresenter, FreeShow | **Done:** Settings theme editor for background, text, accent, and font on the four built-in themes; applies to newly generated slides | Done |
| Chord charts on slides and stage | Quelea, FreeShow | **Done:** chord charts are stored per song section, transposed with the song key, carried to the stage, and kept off audience slides | Done |
| Notes/lyrics auto-fit and overflow warnings | Most mature tools | **Done:** shrink-to-fit plus a red overflow warning in the editor when text still does not fit | Done |
| Crossfade audio between sources, with selectable fade duration and a manual enable/disable | ProPresenter, EasyWorship, FreeShow | **Done:** true two-element crossfade between playlist tracks with Off, 0.5s, 0.7s, 1s, 2s, and 3s options | Done |
| Media bank with drag-to-slide and drag-to-group backgrounds | ProPresenter, FreeShow | **Done:** media bank tab; drag images/videos to the canvas, a slide, or a service item to set the background for one slide or the whole group | Done |
| Plain-text slide editing with blank-line/`//` separators | ProPresenter, Quelea | **Done:** Text mode applies blocks separated by blank lines or `//`, with optional `[Verse]`/`// Verse` labels while preserving design, backgrounds, and images | Done |
| Consistent animated backgrounds across slides | ProPresenter, FreeShow | **Done:** the output keeps the same background video/image mounted across consecutive slides with the same background | Done |
| Per-presentation slide transition, duration, text scale, line clamp, and alignment | ProPresenter, FreeShow | **Done:** optional presenter layout override with crossfade/cut/slide/zoom, duration, text scale, max lines, vertical/horizontal alignment | Done |
| Spotify playlist for pre/post-service loops | FreeShow, ProPresenter | **Done:** admin-connected Spotify account, per-service playlist, automatic play during pre/warm-up/post loops, pause at service start, repeat-context playback | Done |

## 4. Broadcast, audio, and integrations

| Gap | Seen in | Anthem today | Priority |
|---|---|---|---|
| NDI output | FreeShow, ProPresenter, Praisenter, ChurchPresenter | **External/hardware:** requires the NDI SDK and a native output add-on; not part of the browser/Electron output path | External |
| SDI/DeckLink/Blackmagic output and keying | ProPresenter, FreeShow, ChurchPresenter | **External/hardware:** requires a capture/output device and vendor SDK | External |
| Sermon recording, publishing, podcast sharing | Proclaim, ProPresenter | **Done:** booth-microphone recording uploads to the media library, sermon episodes publish to a public RSS feed, and the feed URL is available in Settings | Done |
| Virtual screens/virtual camera | ProPresenter, Proclaim | **External/hardware:** Electron output windows can already be captured by OBS; a virtual-camera driver needs native installation | External |
| MIDI, OSC, Stream Deck, Bitfocus Companion | ProPresenter, FreeShow | **Done:** HTTP GET command/status endpoints, Web MIDI learn/mapping, and an OSC UDP listener on port 9000 (`/anthem/next`, `prev`, `go`, `black`, `stop`, `clear`) | Done |
| Planning Center, Logos, MultiTracks, Playback | ProPresenter, Proclaim, FreeShow | Missing | P5 |
| Public API, webhooks, plugin system | FreeShow, ProPresenter | **Done / partial:** role-scoped Bearer API tokens and signed webhooks with delivery tests; a third-party plugin runtime is not planned | Done / partial |
| Lighting automation | ProPresenter, FreeShow | **Done:** per-slide OSC cues (`/anthem/cue`, `/anthem/live`, `/anthem/black`) to a lighting console, configurable host/port in the presenter | Done |

## 5. Collaboration and workflow

| Gap | Seen in | Anthem today | Priority |
|---|---|---|---|
| Real-time co-editing and presence | Proclaim | **Done:** presence avatars, live item/service updates between editors, and conflict detection when two people edit the same item | Done |
| Share link for review without an account | Proclaim | **Done:** read-only plan/slide link, replace or revoke | Done |
| Email invites, mentions, notifications | Proclaim | **Done:** admin-created accounts, one-hour reset/invite links, `@name` mention notifications in comments, and an in-app notification inbox; SMTP email delivery is not configured by design | Done |
| Approval workflow and "ready" checklist | Proclaim, church workflows | **Done:** comments, statuses, persisted ready checklist, multi-person sign-off recorded in the publish dialog, and in-app notifications | Done |
| Version history UI, diff, rollback | ProPresenter, Proclaim | **Done:** published-version list, item/slide/notes diff against the current draft, and restore-to-draft | Done |
| Auto-download and auto-update of published services in the presenter | Proclaim, ProPresenter | **Done:** auto-load on launch, 5-second published-version watch, background media download, safe live staging | Done |
| Cloud sync between computers | Proclaim, FreeShow | **Done:** push a published service, songs, slides, and media to another Anthem server using an API token | Done |
| Mobile editing | Proclaim, FreeShow | **Done:** the service editor switches between Plan, Canvas, and Design tabs on phones and tablets, with the same autosave and conflict handling | Done |
| Audit log | Commercial/team tools | **Done:** admin audit log records mutating API actions with user, method, path, status, and timestamp | Done |
| Self-service password reset, SSO, 2FA | Commercial tools | **Done / partial:** TOTP two-factor authentication, self-service password change, and administrator-generated one-hour reset links; SSO needs an identity provider and is not built | Done / partial |
| Asset licensing and usage reporting | CCLI/Proclaim/ProPresenter | **Done:** CCLI/copyright fields, slide footer, publish-time usage log, date-ranged report, CSV export | Done |
| Backup/restore UI | Commercial tools | **Done:** admin downloads a consistent database + media zip, uploads a validated restore bundle, and applies it on the next server restart with automatic previous-data backup | Done |
| Server diagnostics and monitoring page | Commercial tools | **Done:** admin monitoring panel with uptime, memory, database/media sizes, record counts, data directory, and recent audit activity | Done |

## 6. Output engineering and reliability

| Gap | Seen in | Anthem today | Priority |
|---|---|---|---|
| Projector test patterns and alignment tools | Quelea, ProPresenter | **Done:** alignment grid, focus/center, color bars | Done |
| Hot-plug display recovery and output restoration | ProPresenter, FreeShow | **Done:** outputs and stage restore when displays are reconnected | Done |
| Per-output resolution, transform, and safe-area profiles | ProPresenter | **Done:** per-display scale, horizontal/vertical offset, 5%/10% safe-area guide, and clean-feed role; output windows use the display's native resolution | Done |
| Edge blending and projector warping | ProPresenter | **Done:** per-output edge blend masks and four-corner keystone warp alongside scale/offset/safe-area | Done |
| Frame-locked stacked projectors | Hardware splitter | **External/hardware:** two mirrored output windows are supported; a hardware HDMI splitter remains the reliable frame-lock path | External |
| Output watchdog/supervisor beyond renderer reload | ChurchPresenter, ProPresenter | **Done:** presenter checks every five seconds and rebuilds crashed/unresponsive output or stage windows | Done |
| Signed installers, auto-update, rollback | Commercial tools | **Blocked:** unsigned NSIS installer works; signing/auto-update need a code-signing certificate and release host | Blocked (external) |
| Crash diagnostics/log bundle, auto-send diagnostics | Commercial tools | **Done / partial:** server diagnostics JSON download, presenter crash/unhandled-rejection log, copy-diagnostics button, and server monitoring. No automatic upload by design. | Done / partial |
| Offline web editing | Proclaim desktop workflow | **Done:** an open service caches locally, edits while the server is unreachable, and syncs the queued draft on reconnect. A service worker keeps the app on the device, so a cold reload while the server is down still opens (signed in as the last user, with services saved on the device listed on the home page). Browsers only allow this on HTTPS or localhost. | Done |

## Recently completed priority additions

1. **Server-relayed tablet stage monitor — Done**
   - Presenter publishes compact live state (current/next text, notes, chords, key/tempo, stage messages, overlays, live/off-air) to the server on each change and every five seconds as a heartbeat.
   - Server stores the latest state in memory and pushes it over authenticated Server-Sent Events.
   - `/stage` works anywhere the server is reachable, with reconnect and “presenter idle” handling.
   - The presenter-hosted LAN stage remains available as an offline fallback.
2. **Tablet chord-sheet access — Done**
   - `/stage` has a Chords tab with sectioned chord charts, lyrics, key, and tempo.
   - Local transposition never edits or saves the library.
   - It follows the current live song automatically and supports manual song selection.

## Optional next steps outside the app

1. **Signing and auto-update** — buy a Windows code-signing certificate and choose a release host; the installer itself is ready.
2. **SongSelect/CCLI API access** — request partner credentials; the report, footer, and token fields are ready.
3. **Full-fidelity deck import** — add a LibreOffice or native converter if the church regularly presents designed PowerPoint decks.
4. **NDI/SDI output** — only if the room adds a broadcast encoder or capture device.
5. **Frame-locked stacked projectors** — use a hardware HDMI splitter; software mirroring is already available.

## Not worth building now

Multi-campus management, a built-in media marketplace, AI features, native mobile apps, a plugin runtime, and virtual-camera drivers. They add surface area without helping this church run Sunday.

---

## Appendix: runtime performance risk

| Rank | Feature group | Runtime cost | Why |
|---|---|---|---|
| 1 | Broadcast stack: NDI, SDI/DeckLink, RTMP, recording, virtual screens, camera input | **Severe** | Per-frame conversion, encoding, network bandwidth, and extra GPU/CPU work while presenting |
| 2 | Multiple independent video outputs, alpha video, 4K video | **High** | Each output window has its own Chromium renderer/decoders; video work multiplies |
| 3 | Heavy compositing: blur, blend modes, masks, chroma keying, edge blending, warping | **High** | Per-frame GPU/CPU work; 4K makes it much worse |
| 4 | Huge media library, built-in asset library, marketplace | **Medium–high at startup/browse** | Indexing, thumbnails, disk I/O, memory; fix image thumbnails before scaling |
| 5 | Real-time collaboration and cloud media sync | **Low for one church async; high for full CRDT/media sync** | Polling metadata is cheap; continuous document/media sync is not |
| 6 | Advanced animations and transitions | **Medium** | More per-frame compositing and JavaScript work |
| 7 | Bible search and parallel translations | **Low–medium** | Use SQLite FTS and lazy-load translations; don't load 200 Bibles into memory |
| 8 | Audio playback, ducking | **Low CPU, high timing sensitivity** | Audio glitches are a reliability issue more than a speed issue |
| 9 | Importers: EasyWorship, PPTX, PDF, SongSelect, CCLI | **Negligible at runtime** | Cost is during import/processing |
| 10 | Stage/remote web apps, projector test patterns, hot-plug recovery, installer/updater | **Negligible** | Mostly networking/event handling or one-time work |

**Rule of thumb:** a 1080p lyrics-and-images service is light. The moment you add live video encoding, alpha/4K video, or several independent video outputs, you are building a broadcast system inside the presenter. Keep those features optional and test on the actual church PC. The auto-sync feature is implemented and cheap: one small metadata request every five seconds and background media downloads only when the published version changes.
