# Worship Software — Architecture and Product Direction

**Goal:** a lightweight, versatile, reliable worship presenter that is easier than ProPresenter and more capable than EasyWorship 2009, with first-class support for multiple screens and a stacked dual-projector audience output.

---

> **Implementation note (November 2026):** Anthem is implemented as a TypeScript monorepo rather than the C#/Avalonia recommendation below. The deciding requirement was the full WYSIWYG slide designer on the web plus a presenter that must render exactly the same slides. Sharing one React renderer between the browser, editor previews, and projector output removes a whole class of visual drift and lets the team ship a coherent product with one UI stack. The presenter is Electron, with local caching, separate output windows, a localhost asset server, and offline snapshots. The architectural principles below still apply: the live output is local, the website never drives the projector, published snapshots are immutable, and the booth can run without the network. If native footprint later becomes the dominant constraint, the C#/Avalonia path in sections 2–3 remains the fallback.

## 1. Decisions at a glance

| Decision | Recommendation |
|---|---|
| Language / UI | **C# on .NET 10 LTS + Avalonia 12** (Windows-first, cross-platform capable) |
| Rendering | **SkiaSharp** for text/slides; **FFmpeg** (or LibVLC where convenient) for media |
| Storage | **SQLite** (WAL mode), atomic writes, automatic backups |
| Process model | **Control UI and live output run in separate processes.** The output host owns live state. |
| Screens | Model **output roles/groups**, not raw monitors: Audience, Stage, Livestream, Overflow, Confidence |
| Team preparation | **Cloud web app for planning/review + local desktop presenter with a full offline cache.** The website never drives the live output. |
| Dual projectors | **Hardware 1×2 HDMI splitter is the most reliable solution** for the stacked pair; also implement an app-level mirror group for flexibility |
| Fastest path to a usable tool | Fork/simplify **FreeShow** (Electron/TypeScript, GPLv3); it already has multiple outputs, stage display, remote, NDI, and importers |
| Best long-term product | Build native in C#; use FreeShow/OpenLP/Quelea as feature and format references, not as code to copy if proprietary |

**The most important sentence in this document:** stability is an architecture property, not a language property. A native app with one process that renders the live screen can still crash on Sunday. A well-isolated output process can keep the congregation screen alive even if the control UI dies. Design for failure from day one.

---

## 2. Language and UI stack

### Recommendation: C# / .NET 10 + Avalonia 12

Why this is the best fit for a lightweight worship presenter:

- **Memory-safe and compiled.** No manual memory management, no interpreter startup penalty. Typical control UI + output host memory is roughly 100–250 MB, versus 400–800 MB for Electron.
- **Fast enough for the job.** Text layout, image composition, transitions, and 1080p video are not CPU-bound problems on modern hardware; GPU rendering dominates. C# is comfortably fast here.
- **Excellent Windows integration.** Display enumeration, per-monitor DPI, hot-plug events, keep-awake, named pipes, crash handling, and single-instance behavior are all straightforward.
- **Mature ecosystem.** SQLite, SkiaSharp, FFmpeg bindings, PDFium, image decoding, HTTP/WebSocket servers, dependency injection, logging, and testing are all first-class.
- **Avalonia 12 is current and MIT-licensed.** Skia-based renderer, good text shaping (HarfBuzz), 4K/HiDPI support, and Windows/macOS/Linux from one codebase. If you later need macOS/Linux, the UI is not a rewrite.
- **Deployment is manageable.** Self-contained .NET 10 build is roughly 60–100 MB installed; framework-dependent is much smaller. No bundled Chromium and no Node runtime.
- **Maintainable by a small team.** C# is easier to hire for and easier for a volunteer developer to learn than Rust or C++.

Use **.NET 10 LTS** (supported through November 2028), not .NET 8/9, which are at or near end of support.

### Stack comparison

| Option | Strengths | Weaknesses | Choose when |
|---|---|---|---|
| **C# + Avalonia** | Light, fast startup, memory-safe, excellent Windows integration, MIT UI toolkit, cross-platform later | Video-over-text compositing and alpha video take real engineering | You want a lightweight product and can invest in a proper renderer |
| **TypeScript + Electron** (FreeShow stack) | Best text/CSS/animation/alpha-video support; fastest development; huge ecosystem; multiple windows are easy | 400–800 MB RAM, slower startup, Chromium/Electron upgrade burden, inherited failure modes | You are forking FreeShow and need to ship in weeks |
| **Rust + Tauri v2** | Smallest installer and memory footprint; native window management; web UI | WebView2 runtime dependency on Windows; Rust learning curve; media/GPU integration is more work | Your team is already strong in Rust and values footprint above all |
| **C++ + Qt** | Maximum control and performance; mature multimedia | Memory-safety risk, slow development, packaging and maintenance cost | You have a senior C++/Qt team and broadcast-grade requirements |
| **Python + Qt** | Fast prototyping; huge library ecosystem | GIL, interpreter startup, packaging pain, weaker real-time guarantees; OpenLP's UI debt is a warning | Prototype or internal tool only |
| **Java + JavaFX** | Stable, cross-platform, mature | Packaging friction, weaker video, JVM startup/memory; Quelea's video fragility is a warning | You are extending Quelea specifically |
| **Flutter** | Excellent UI, single codebase | Desktop multi-window and video integration are still awkward for this use case | Not recommended for the live output path |

### Hybrid option

If you want the native shell's reliability but need Chromium-grade motion graphics or alpha video, host **only the output renderer** in a WebView2 window, keep the control UI native, and communicate over a local IPC channel. This is valid, but it adds a second UI stack and more failure modes. Do not do it for v1 unless alpha video is a hard requirement.

### Honest caveat

The hardest part of the native path is **compositing video and text**. Chromium gives you that for free; Avalonia does not. For v1, support:

- static/image backgrounds,
- full-frame video slides (no text overlay),
- text over static backgrounds.

Add text-over-video, alpha WebM, and motion backgrounds in a later phase, with a proper FFmpeg decode → GPU texture → Skia composite pipeline. If those effects are core to your visual identity, either budget several extra weeks or choose the Electron/FreeShow path.

---

## 3. Process and rendering architecture

### Process model

```
┌─────────────────────────────┐        commands / state        ┌──────────────────────────────┐
│  Worship.App (Avalonia)     │ ─────────────────────────────► │  Worship.OutputHost          │
│  library, planner, preview  │ ◄───────────────────────────── │  live state, render loop,    │
│  settings, diagnostics      │        status / previews       │  output windows, media clock │
└─────────────┬───────────────┘                                │  stage/remote web server     │
              │                                                └──────────────┬───────────────┘
              │ SQLite                                                         │
              ▼                                                               │ presents
┌─────────────────────────────┐                                ┌──────────────▼───────────────┐
│  Worship.Data               │                                │  Audience displays (mirror)  │
│  songs, services, media,    │                                │  Stage window / browser      │
│  backups, importers         │                                │  Livestream / overflow       │
└─────────────────────────────┘                                └──────────────────────────────┘
```

### Components

- **Worship.App** — the operator UI: library, service planner, theme editor, settings, previews, diagnostics. It never renders the live output directly.
- **Worship.OutputHost** — a separate executable. Owns the live service state, render loop, output windows, media clock, transitions, and the local web server for stage/remote. It is the authoritative source of "what is live right now."
- **Worship.Core** — domain models, command/state contracts, validation, undo/redo logic.
- **Worship.Data** — SQLite schema, migrations, importers, backup/restore, media indexing.
- **Worship.Rendering** — scene graph, text layout, theme resolution, transitions, test patterns. Shared by the UI preview and the output host so they cannot drift visually.
- **Worship.Media** — FFmpeg/LibVLC wrappers, thumbnail generation, preloading, missing-file handling.
- **Worship.StageServer** — HTTP/WebSocket server serving the stage and remote web apps. Host it in the output host so it survives a control UI crash.
- **Worship.Supervisor** (recommended) — a tiny process that starts the UI and output host, restarts either after a crash, and writes crash logs. If you want only two processes, let the UI supervise the output host; the output host must still keep running if the UI dies.

### IPC rules

- Use **named pipes** on Windows (Unix domain sockets later) with JSON or MessagePack.
- Messages are **commands with sequence numbers**: `LoadItem`, `SetSlide`, `SetLayer`, `Transition`, `Clear`, `PlayMedia`, `SetOutputGroup`.
- On connect/reconnect, send a **full snapshot**, then incremental commands. Commands must be idempotent where possible.
- The output host sends **status + low-resolution preview frames** (10–15 fps) to the UI. Never stream full-resolution frames over IPC.
- Heartbeat every second. If the UI disappears, the output host keeps presenting. If the output host disappears, the UI alerts and the watchdog restarts it.
- Persist a live snapshot on every slide change. On output-host restart, restore the last slide, layer states, and media position.

### Reliability rules

1. **UI crash must not blank the congregation screen.** The output host keeps running.
2. **Output-host crash must not lose data.** Watchdog restarts it and restores the last snapshot.
3. **Atomic database writes.** SQLite WAL, `BEGIN IMMEDIATE`, write-temp-then-rename for exports, nightly backups, integrity check on startup.
4. **Safe mode.** If the app crashed last time, offer a startup mode with outputs disabled and settings reset.
5. **Display hot-plug.** Listen for display changes; keep the output window alive on a hidden position; restore it when the display returns. Never silently move the audience output onto the control screen.
6. **GPU device loss.** Recreate the device, reload textures, and keep presenting; do not crash or exit.
7. **Media decode errors.** Show a clear error on the operator UI, keep the last good frame on the output, and continue the service.
8. **No auto-update during service hours.** Stable/beta channels, explicit update action, rollback installer.
9. **Keep-awake, cursor hidden, topmost, no focus stealing.** Do not use exclusive fullscreen; use borderless fullscreen.
10. **Test with failure injection.** Kill the UI, kill the output host, unplug a display, corrupt a media file, run an 8-hour soak loop, and verify recovery.

### Why this matters

ProPresenter and EasyWorship failures often come from the live output being coupled to the library/UI/database process, or from media decode and GPU context loss. Separating the output host is the single highest-leverage reliability decision you can make. It also lets you restart the UI during a service without the congregation seeing anything.

---

## 4. Screens and dual projectors

### Output roles, not monitors

Operators should think in roles, not HDMI ports:

- **Audience** — the congregation. May contain one or more displays, mirrored.
- **Stage** — current/next lyrics, chords, key, clock, countdown, notes, service order.
- **Livestream** — clean feed without lower thirds or stage-only content.
- **Overflow** — another room, same or delayed content.
- **Confidence** — stage-like view for the speaker.

Each output has a **style/profile** and a **display assignment**. A display is identified by EDID/name, resolution, and desktop position; the app should remember it and handle changes gracefully.

### Display setup wizard

On first run, show a full-screen number/color on each display and ask the operator: "Click the screen showing 1. Is this Audience, Stage, or something else?" This is far more reliable than a dropdown of monitor names. Include a "Test output" button that shows a pattern and a "Identify displays" action that can be rerun at any time.

### Dual projectors: three options

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **A. Hardware 1×2 HDMI splitter** (recommended for a fixed stacked pair) | PC → powered splitter → both projectors. PC sees one display. | Perfect frame sync, zero software complexity, identical signal, survives one projector being off, no GPU/refresh mismatch | Costs $30–150; cannot independently calibrate/adjust one projector from software; needs a good powered splitter with EDID management |
| **B. OS duplicate/clone** | Windows duplicates one display to two outputs. | Free, no code | Common resolution/refresh limitations; EDID and hot-plug quirks; per-display color management; not ideal for different projector models |
| **C. App-level mirror group** | One logical output, two windows, one scene, shared media clock. | Independent per-display transform/calibration; works with different resolutions; no extra hardware; supports future edge blending/warping | More code and QA; must prove no tearing/drift; two windows to manage |

**Recommendation:** use **A** for the stacked pair in your own install, and implement **C** as a product feature so the app is not dependent on a splitter. Treat **B** as a fallback, not the primary plan.

### How to implement the mirror group correctly

- Render the scene **once per frame** into an offscreen render target.
- Present/copy that same frame to each display in the group. Do not run two independent render loops with separate clocks.
- Share one **monotonic media clock** for video and transitions across all displays.
- Keep both displays on the **same GPU** and **same refresh rate** where possible. Mixed GPUs/refresh rates can drift or tear.
- An alternative for a stacked pair is one borderless window spanning the union of both displays, drawing the scene into each display's viewport. One swap chain gives perfect frame sync; handle different resolutions and desktop positions with per-viewport transforms.
- Test with a 60 fps motion pattern (moving crosshair, frame counter) on both projectors. If you see drift/tearing, move to a splitter or a genlock-capable card.

### Alignment and brightness

Stacked projection doubles lumens, but perceived brightness is not linear, and misalignment looks worse than a single projector. Provide:

- **Test patterns:** grid, crosshair, circles, 1-pixel lines, grayscale ramp, color bars, text sample, frame counter.
- **Per-display offset/scale, edge blend, and 4-corner warp/keystone** are built; prefer physical alignment first.
- **Physical alignment first:** identical projector models, same lens, same zoom/shift, same distance, same settings. Avoid digital keystone if it costs resolution.
- **Matching:** same lamp/laser power, iris, color mode, gamma, and dynamic contrast settings. If one projector is dimmer, calibration can compensate, but you lose brightness; fixing the hardware is better.
- **3D LUT / color calibration is intentionally abandoned** for this church build; use the display's hardware calibration controls.
- **Heat and ventilation:** stacked projectors double heat; do not improvise the mount.
- **Cables:** equal lengths, active/fiber HDMI for long runs, no cheap adapters. For 4K60, verify HDMI 2.0+ bandwidth and splitter support.

### Stage and remote

- Serve the stage view as a **local web page** over HTTP/WebSocket. Any tablet, phone, or TV with a browser can be a stage display; a wired HDMI monitor is also supported as an output window.
- Show a QR code and a short URL; require a PIN for control, not for read-only stage.
- Stage defaults: current/next lyrics, clock, countdown, key/tempo, chords, notes, service order, operator messages. Keep it configurable, but ship a good default.
- Remote: next/prev, go live, clear, search/jump, and a small live preview. Same local server; no cloud dependency.
- If Wi-Fi is unreliable, use a wired stage monitor; the browser still works over localhost.

---

## 5. Minimum robust feature set

The goal is not "few features." It is **few concepts**. EasyWorship 2009 was intuitive because the mental model was simple: Schedule → Preview → Live. Keep that. Hide the rest.

### P0 — the smallest product that can run a Sunday service

| # | Feature | What "done" means |
|---|---|---|
| 1 | **Song library** | Title, author, CCLI number, key, tempo, sections (verse/chorus/bridge), rich text, background, search. Import from EasyWorship, OpenLP, OpenSong, ChordPro, and plain text. |
| 2 | **Service plan** | Ordered list of songs, scripture, media, and announcements. Drag/drop, reorder, duplicate, notes, autosave. |
| 3 | **Presenter** | Preview (next) vs Live (current), Go Live, next/prev, back, clear to black/logo, cut/fade. Every live action recoverable. |
| 4 | **Audience output group** | One logical output mirrored to N displays; display wizard; hot-plug recovery; per-display transform. |
| 5 | **Stage output** | Current/next, clock, countdown, key/tempo, chords/notes, service order; browser and HDMI/window modes. |
| 6 | **Themes** | 5–8 built-in, good-looking themes. Edit font, size, color, outline, shadow, alignment, safe area, background image. Per-song override. |
| 7 | **Scripture** | Local public-domain Bible (KJV/ASV/WEB), reference parser (`John 3:16-18`), search, quick add. |
| 8 | **Media** | Images as backgrounds/slides; fit/fill; preload; missing-file handling. Video can be a full-frame slide in v1. |
| 9 | **Reliability** | Autosave, backups, output watchdog, crash recovery, keep-awake, single instance, diagnostics bundle. |
| 10 | **Remote** | Local web remote with QR/PIN: next/prev, go live, clear, search/jump. |

### P1 — after the core is stable

- Video backgrounds with loop/mute/fit/fill/preload.
- PDF import (sermon slides) via PDFium; PPTX via LibreOffice if installed, not bundled.
- Lower thirds, logo bug, announcement loop.
- Countdown to service, stage messages.
- Per-output styles (room vs livestream), clean feed.
- Chord transposition and chord charts.
- CCLI usage report/export.
- NDI output (for livestream), MIDI/OSC, Stream Deck.
- Planning Center/CCLI SongSelect integrations.

### P2 — later, only if users ask

- PPTX import built in.
- Alpha video (WebM VP9/ProRes 4444) and motion backgrounds.
- Edge blending and projector warping.
- 3D LUT/professional calibration (abandoned; use hardware calibration).
- RTMP streaming, cloud sync, multi-user collaboration, mobile app.
- AI scripture detection, voice control, automatic song arrangement.

### Explicit non-goals for v1

Cloud sync, AI, multi-site management, plugin marketplace, a full layer compositor, professional color grading, a built-in social media scheduler, and a mobile app. Every one of these adds failure modes and support burden.

### UX principles

- **Three-pane layout:** Library/Service on the left, Preview in the center, Live on the right. This is the EasyWorship 2009 model and it is still right.
- **Two modes:** Prepare and Present. Present mode hides editing and enlarges live controls. One-click switch.
- **Plain language:** "Live," "Next," "Black," "Logo," "Stage." Avoid "layers," "compositions," "playlists," and "scenes" unless the user is in Advanced mode.
- **No modal dialogs during live.** Never block the operator with a dialog they must dismiss before advancing a slide.
- **Undo/back.** Accidental changes should be reversible. "Back" should always work.
- **Safe clear.** Clear to black or logo, never to a confusing desktop or a frozen frame with no indication.
- **Output status strip:** "Audience: 2 displays · Stage: 3 devices · Healthy." Clicking it opens output controls.
- **Setup wizard:** displays → import library → choose theme → test. Five minutes, not fifty.
- **Sample service** on first run so a volunteer can press Go Live immediately and see how it works.
- **Error messages with a fix:** "Projector 2 is disconnected. Showing on Projector 1 only. [Reconnect] [Choose another display]." Never a stack trace.
- **Simple/Advanced toggle.** Advanced reveals output routing, stage layouts, integrations, and theme internals.

---

## 6. Open-source landscape

| Project | Stack / license | What it is good for | Fit as a base |
|---|---|---|---|
| **FreeShow** | TypeScript/Svelte/Electron, GPLv3 | Multiple outputs, stage display, browser remote, NDI, Blackmagic, RTMP, 200+ Bibles, importers from EasyWorship/ProPresenter/OpenLP/OpenSong. Very active (1.6.7 stable Oct 2026). | **Best feature match and fastest fork.** Heavy Electron footprint and a complex UI; GPL; single-maintainer release risk; test multi-output video carefully. |
| **OpenLP** | Python/Qt, GPLv2 | Mature song/Bible data model, importers, browser stage view, long track record. 3.1.7 (Feb 2025), 4.0 underway. | **Reference, not a base.** Dated UI and architecture; no NDI; a lightweight rewrite would fight the codebase. |
| **Quelea** | Java/JavaFX, GPLv3 | Simple lyric-first UX, stage chords, Zefania Bibles, EasyWorship/OpenLP importers, lightweight. 2024.0 with fixes in 2026. | **UX reference.** Video playback is fragile; Java packaging is friction. |
| **Praisenter** | Java/JavaFX, BSD-3 | Multi-display, templates, multilingual, NDI; permissive license. v3.1.13 (Jul 2026). | **Code-reuse option** if you want permissive Java code; smaller community and Java stack. |
| **ChurchPresenter** | Kotlin/Compose Desktop, GPLv3 | New (2026), explicitly built with output isolation/watchdog, NDI/DeckLink, signage, output profiles. | **Architecture reference**, especially output isolation; too new to depend on. |
| **OpenSong** | Deprecated, but its file format is widely supported | Import/export compatibility. | Format only. |
| **OBS Studio** | C/C++, GPLv2 | Streaming, NDI, scene composition, recording. | Companion for livestream, not a lyrics app base. |

### FreeShow: the standout, with caveats

FreeShow is the closest open-source equivalent to what you described. It already supports:

- multiple simultaneous outputs with per-output styling,
- stage display in a browser or an output window,
- phone remote,
- NDI and Blackmagic output,
- RTMP streaming,
- 200+ Bible versions via API.Bible,
- imports from EasyWorship, ProPresenter, OpenLP, OpenSong, VideoPsalm, and more.

If your goal is "a working tool for our church in the next month or two," the fastest path is to **use FreeShow as-is, or fork it and strip it to a simple three-pane UI**. Add the mirror-group concept and a watchdog. Do not rewrite it from scratch just to change the UI.

Caveats:

- **GPLv3.** If you distribute a modified binary, you must make the source available under GPLv3. Internal church use is not distribution, but sharing installers is. If you want a proprietary product, do not copy GPL code.
- **Electron footprint.** 400–800 MB RAM and slower startup on older church PCs.
- **Single-maintainer release risk.** The project is donation-funded and releases run through a small team; keep a known-good installer and avoid automatic updates before a service.
- **Cloud sync and startup reliability** have had reported issues; test your workflow and keep local backups.
- **Multi-output video** has had bugs in the past; test 1080p60 video on both projectors before relying on it.
- **UI complexity.** FreeShow is powerful but busier than EasyWorship 2009; a "Simple Mode" is a genuine product opportunity.

### Is FreeShow's stack the bottleneck?

FreeShow is **not** written in a lightweight runtime. It is TypeScript + Svelte on **Electron**, which bundles Chromium and Node. TypeScript/Svelte is not the slow part; Electron's baseline is.

| Dimension | FreeShow / Electron | Native C# / Avalonia |
|---|---|---|
| Cold start | 3–8 s typical | 1–3 s typical |
| RAM with 3 outputs | 400–800 MB typical | 100–250 MB typical |
| Installed size | 150–300 MB | 60–100 MB |
| UI responsiveness | Good; Svelte is efficient | Good |
| Slide-change latency | Dominated by preload/GPU, not language | Dominated by preload/GPU, not language |
| Video / alpha / motion graphics | Excellent out of the box | Needs FFmpeg/GPU work |
| Stability in year one | Battle-tested, with known weak spots | More unknown bugs |
| Stability ceiling | Main process is a single point of failure | Higher if output process is isolated |
| Time to feature parity | Already there | 6–12 months to MVP, years to parity |

You can optimize a FreeShow fork without rewriting it:

- Pin a known-good version and disable auto-update before services.
- Remove/disable NDI, Blackmagic, RTMP, cloud sync, MIDI/OSC, and other unused features.
- Use one output window plus a hardware splitter instead of two Electron output windows.
- Keep backgrounds at 1080p, transcode videos to H.264, and preload the next item.
- Reduce preview resolution/frame rate.
- Add renderer-crash reload and a supervisor that restarts the app and restores state.

What you cannot easily fix in Electron is the **main-process single point of failure**: output windows are managed by the main process, so a main-process crash takes them all down. A supervisor can restart the app, but the audience sees a brief black screen. True output-process isolation is the main architectural reason to go native.

**Decision rule:** measure FreeShow on the actual church PC with the actual projectors and a real service. If cold start is acceptable, RAM stays under ~1 GB with all outputs, video is smooth, and a two-hour soak passes, the rewrite's return on investment is poor. If it swaps, stutters, or fails on projector hot-plug, native is justified. If you need a proprietary license, FreeShow's GPLv3 is disqualifying regardless of performance.

### Formats and libraries worth reusing

- **OpenLyrics XML** — song interchange format.
- **ChordPro** — chord/lyric text format.
- **Zefania XML / OSIS** — Bible import formats.
- **CCLI SongSelect** — licensed song data; respect licensing.
- **PDFium** — PDF rendering for sermon slides (BSD-style).
- **FFmpeg** — media decode/encode; use an LGPL build if you need proprietary distribution.
- **LibVLC** — playback; LGPL.
- **SkiaSharp** — 2D rendering; MIT.
- **HarfBuzz** — complex-script text shaping; MIT.
- **SQLite** — public domain.

### Licensing note

If you build a proprietary product, avoid GPL code from FreeShow/OpenLP/Quelea/ChurchPresenter. You can still study their behavior and file formats. Use permissive components: Avalonia (MIT), SkiaSharp (MIT), SQLite (public domain), PDFium (BSD), HarfBuzz (MIT), LibVLC (LGPL), and an LGPL FFmpeg build. Praisenter's BSD-3 code is an option if you want to reuse Java components with attribution.

---

## 7. Build vs. fork

| Your goal | Best path | Time to usable | Main risk |
|---|---|---|---|
| Internal church tool, need it now, team knows web/TS, GPL is acceptable | **Fork FreeShow**, add Simple Mode + mirror group + watchdog, freeze a stable version | 1–3 months | Inherited Electron complexity, GPL, upstream divergence |
| Free/open-source product with a lighter, simpler UX | **Build native C#**, use FreeShow as a feature benchmark | 6–12 months | Renderer/media work, display edge cases, scope creep |
| Commercial/proprietary product | **Build native C# with permissive dependencies**, no GPL code | 9–18 months | Support burden, licensing, competition |
| Not sure yet | **2-week validation**: run FreeShow/OpenLP/Quelea in a real service, test the projectors, interview operators, then decide | 2 weeks | Analysis paralysis; set a decision date |

### What I would do

1. **Do not start by writing code.** Run a real service with FreeShow and with your current EasyWorship setup. Test the dual-projector options (splitter vs two outputs). Measure startup time, RAM, and failure points. Talk to the volunteers who will actually operate it.
2. **Build a vertical slice native**, even if you later choose FreeShow: song library → service plan → preview/live → one audience output mirrored to two displays → stage browser. This proves the architecture and the UX in 4–6 weeks.
3. **Decide with evidence.** If the native slice feels good and you have the time, continue. If the schedule is tight, port the UX lessons to a FreeShow fork.
4. **Do not build the whole feature list before testing with a real service.** The features that matter on Sunday are not the ones that look impressive in a demo.

---

## 8. Roadmap and effort

### Phase 0 — Validation (1–2 weeks)

- Install FreeShow, OpenLP, and Quelea on the actual church PC.
- Run a rehearsal with each; note startup, RAM, output behavior, stage usability, and failure recovery.
- Test the two projectors: hardware splitter vs two extended displays vs Windows clone. Measure alignment and brightness.
- Interview 2–3 operators. Ask what they fear and what they do every Sunday.
- Write a one-page must-have list and a one-page non-goal list.
- Decide: fork FreeShow or build native.

### Phase 1 — Vertical slice (4–6 weeks)

- C# solution skeleton: App, OutputHost, Core, Data, Rendering, StageServer.
- SQLite schema + song library + basic service plan.
- Preview/live with Go Live, next/prev, black/logo.
- One audience output group mirrored to two windows; display wizard.
- Stage browser page with current/next and clock.
- Autosave + snapshot restore + output watchdog.
- Test with a real rehearsal; fix the top 10 usability issues.

### Phase 2 — Usable v1 (6–10 weeks)

- Themes + theme editor; backgrounds; images.
- Scripture database + reference parser + search.
- EasyWorship/OpenLP/OpenSong importers.
- Web remote with QR/PIN.
- Display hot-plug, error handling, diagnostics bundle, installer.
- Performance pass: startup < 3 s, slide change < 100 ms, 8-hour soak.
- Beta with 2–3 churches.

### Phase 3 — Polish and v1 release (4–6 weeks)

- PDF import, lower thirds, countdown, stage messages.
- Per-output styles (room vs livestream).
- Documentation, onboarding, sample service, keyboard shortcuts.
- Stable/beta channels, rollback installer, backup/restore test.
- Definition of done: three consecutive services without a crash; a new volunteer can run it after 30 minutes of training; unplugging a projector does not blank the audience; no data loss on power cut.

### Phase 4 — Optional integrations

NDI, MIDI/OSC, Stream Deck, Planning Center, CCLI reporting, PPTX, alpha video, edge blending.

### Effort estimate

- **Native v1:** one experienced developer + part-time designer/QA, 6–9 months. Solo, 12+ months.
- **FreeShow derivative:** one developer, 1–3 months to a simplified, stable derivative, plus ongoing Electron/GPL maintenance.
- **Commercial product:** add 3–6 months for support, licensing, installer/signing, documentation, and a test matrix.

---

## 9. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Scope creep | Never ships; becomes another ProPresenter | Written non-goals; Simple/Advanced; ship P0 first |
| Video-over-text compositing | Core visual feature missing or unstable | Constrain v1 to static backgrounds + full-frame video; budget a proper FFmpeg/GPU pipeline later |
| PPTX import | Churches rely on PowerPoint | PDF import first; optional LibreOffice headless; do not bundle it |
| Bible licensing | Legal risk | Public-domain Bibles + API.Bible; never bundle NIV/ESV/NLT without permission |
| CCLI/lyrics licensing | Legal risk | Store CCLI numbers; display copyright line; provide usage report; educate users |
| Display/GPU diversity | Works on dev machine, fails at church | Test matrix; output host; safe mode; display hot-plug tests; prefer same GPU/refresh |
| Volunteer usability | Software is powerful but unused | Test with non-technical operators; big buttons; undo; plain language; onboarding |
| Support burden | One bad Sunday kills trust | Diagnostics bundle; logs; stable/beta channels; known-good installer; no Sunday auto-updates |
| GPL | Cannot ship proprietary | Decide license before writing code; avoid GPL code if commercial |
| Fork maintainer risk | FreeShow changes break your fork | Pin a version; contribute upstream where possible; budget merge time |
| Projector alignment/heat | Bad visual result despite good software | Test patterns; physical alignment; identical settings; ventilation; consider a single brighter projector |
| Hardware failure | Black screen | Keep a spare HDMI cable/splitter; output watchdog; clear fallback; UPS |

---

## 10. Open questions

1. **Windows-only, or must macOS/Linux work?** Windows-first is simpler; Avalonia keeps the door open.
2. **What is your team strongest in:** C#, web/TypeScript, Rust, or something else?
3. **Is this an internal church tool, a free/open-source project, or a commercial product?** This decides the license and the build-vs-fork path.
4. **What is the timeline and budget?** Weeks vs months changes the recommendation more than any language comparison.
5. **Which features are truly non-negotiable:** video backgrounds, alpha motion graphics, PPT/PDF import, NDI/livestream, stage chords, CCLI reporting?
6. **What are the two projectors:** model, native resolution, refresh rate, how they are cabled today, and are they stacked or side-by-side?
7. **Do you want to migrate the EasyWorship 2009 library?** Validate the importer against the actual database early; it is a common make-or-break requirement.

---

## 11. Addendum: cloud collaboration and web preparation (the Proclaim model)

**This addendum supersedes the build-vs-fork guidance in section 7 when team preparation and review from a website is a requirement.**

### The product becomes two planes

| Plane | What it is | When it is used | Failure tolerance |
|---|---|---|---|
| **Planning plane** | Web app + API + Postgres + object storage: service plans, songs, Bible, media, comments, permissions, approvals | During the week, from anywhere, by the team | Can tolerate latency, offline, cloud outages |
| **Presentation plane** | Desktop presenter + local SQLite + media cache + output host + local stage/remote server | Sunday morning, in the booth | Must work offline, start fast, never lose the live screen |

The interface between them is a **published, immutable service snapshot**: the service document plus a manifest of every asset (SHA-256, size, type), theme, Bible text, song arrangement, and output profile. The desktop downloads and verifies the snapshot, then can present with no internet connection. The website never drives the live output.

This is exactly Proclaim's model: cloud-based preparation and collaboration, a desktop app for presentation, local caching/offline mode, a backup file, and a local Wi-Fi remote.

### What Proclaim gets right

| Proclaim behavior | Lesson for your product |
|---|---|
| Desktop app (Mac/Windows) does the presenting; web/mobile editing syncs to the booth | **Do not build a web-only presenter.** The browser is the planning surface, not the output engine. |
| Web editor renders locally and caches media on-device | Share a rendering specification between web and desktop; do not server-render every preview. |
| Desktop caches the whole presentation and shows a green sync/ready state | Make "all media downloaded and verified" an explicit, visible state before Sunday. |
| Offline mode plus a `.prs` backup/restore file | Support a portable service bundle with all assets for no-internet Sundays. |
| Unlimited seats, church groups, team permissions, invite by email | Model organizations, teams, roles, and share links from day one. Collaboration is the paid value, not per-seat licenses. |
| Four-part service flow: Pre-Service Loop, Warm-Up, Service, Post-Service Loop; auto-start at service time; "Go On Air" | Make the product **service-centric**, not slide-centric. Auto-run the pre-service loop and countdown; start the service on time. |
| Local Wi-Fi remote, with internet fallback | Stage/remote should connect directly to the booth over LAN and keep working without internet. |
| Share a presentation with anyone with a link; local rendering in the web editor | Add a read-only review link and comments before building full web editing. |
| Pricing roughly $270–$1,000/year, with web/mobile editing in the Pro tier | Churches pay for collaboration and prepared content. A free desktop client plus paid cloud is a viable open-core model. |

Proclaim's web/mobile editing is recent (late 2026) and sits behind the Pro tier. That leaves room for a simpler, cheaper, or open-source alternative—especially one that is lighter and handles dual-projector mirroring as a first-class feature.

### What changes in your build

1. **Backend and identity.** You need accounts, organizations, teams, roles, invitations, share links, audit logs, and tenant isolation.
2. **Cloud data and media.** Postgres for structured data; object storage (S3/R2) for images, video, fonts, and backups; thumbnails, transcoding, quotas, and egress-cost controls.
3. **Sync and versioning.** A service document schema, asset manifest, immutable snapshots, optimistic concurrency, conflict handling, and an offline outbox on the desktop.
4. **A "Ready for Sunday" workflow.** Draft → In Review → Approved/Ready → Downloaded/Verified → Live. A checklist covering missing media, unresolved comments, Bible text, stage notes, and output assignments.
5. **A web planning editor.** At minimum: create/reorder service items, search and add songs, add Bible references, select media, add notes, assign people, comment, approve. Full WYSIWYG slide design can come later.
6. **A desktop sync/ready experience.** "Today's Service," last synced time, asset download progress, green Ready badge, "Update available," offline indicator, backup/export.
7. **Operations.** Hosting, backups, disaster recovery, monitoring, security reviews, support, and possibly billing. This is a SaaS, not just an app.
8. **A larger team and timeline.** Add roughly 3–6 months for a credible collaborative v1, plus ongoing hosting and support. You need full-stack/backend/DevOps skills, not only desktop rendering.

### What does not change

- The **output host** architecture: live output stays isolated from the control UI and is recoverable.
- The **dual-projector mirror group** and hardware splitter recommendation.
- **Local stage/remote** over LAN.
- **Offline reliability**: the booth machine must be able to run the whole service without the cloud.

### Sync and readiness model

- **Service document:** JSON with ordered items, references, overrides, notes, assignments, and output profiles.
- **Assets:** content-addressed by SHA-256, immutable; uploads are presigned, deduplicated, transcoded, and given thumbnails.
- **Snapshots:** publishing creates an immutable version with an asset manifest. The desktop downloads the snapshot and all missing assets, verifies checksums, and only then marks the service **Ready**.
- **Live state is frozen:** a new web edit creates a new draft/version. The booth shows "3 changes available" and applies them explicitly—before the service or at a safe point. Never mutate the live slide under the operator.
- **Offline edits:** queue changes locally; on reconnect, push with a base version. On conflict, show a diff and ask the operator/editor to choose. Do not silently last-write-wins a service plan.
- **Collaboration level for v1:** asynchronous editing with item-level locks and comments is enough for most volunteer teams. Real-time co-editing (CRDTs such as Yjs/Automerge) is a significant addition; defer it until simultaneous editing is a proven requirement.
- **Recovery:** keep the last N snapshots, allow rollback, and export a portable bundle for USB transfer.

### Stack implications

The presenter recommendation does not change: **C#/Avalonia for a lightweight, proprietary-friendly presenter**, or **FreeShow/Electron for the fastest open-source path**.

What changes is the surrounding system:

- **If the website is for planning and review only:** native C# presenter + ASP.NET Core/Postgres/S3 backend + React or Svelte web app is clean. The web preview can be approximate; the desktop remains the design source of truth.
- **If the website must be a full WYSIWYG slide editor:** a shared web renderer becomes valuable. FreeShow/Svelte or Tauri/Svelte lets the desktop and web share rendering components and types. Native C# would require a second renderer or a WebView-based editor.
- **If you fork FreeShow:** you still have to build the entire cloud/web/sync layer; its existing cloud sync is not sufficient. But Svelte code sharing and its presenter features are a real advantage. The GPLv3 client can be open source while the hosted service is proprietary (GPLv3 is not AGPL), which supports an open-core business.
- **If you need proprietary code:** build the native presenter and a separate web stack; avoid GPL code.

### Revised build options

| Path | Presenter | Web/backend | Time to collaborative v1 | Best for |
|---|---|---|---|---|
| **A. FreeShow fork + new cloud** | FreeShow/Svelte/Electron (GPL) | SvelteKit + Supabase or Node/Postgres | 4–8 months | Internal church tool or open-source project; fastest |
| **B. Native presenter + cloud** | C#/Avalonia | ASP.NET Core + Postgres + React/Svelte | 9–15 months | Proprietary, lightweight product |
| **C. Shared web renderer** | Tauri or Electron + Svelte | SvelteKit + Node/Postgres | 6–12 months | Full web editing with code sharing; more media/WebView risk |
| **D. Web-only presenter** | Browser | Same | 3–6 months | **Not recommended** for Sunday-critical output |

### Recommendation

If this is for your church and you want it within a year: **fork FreeShow for the presenter, build a SvelteKit/Supabase planning-and-review app, and replace FreeShow's cloud sync with immutable service snapshots and an offline cache.** That is the shortest path to the Proclaim-style workflow without rebuilding the hardest part—the presenter.

If this is a commercial product where lightweight, native performance, and proprietary licensing matter: **build the C# presenter and a separate web/backend stack.** Expect 12–18 months, not 6. Start with planning/review, comments, permissions, and the Ready workflow; add full web slide editing later.

Either way, the **website is a first-class product**, but the **Sunday presentation must remain local and offline**. Copy Proclaim's workflow and offline discipline, not its subscription/media-library moat.

### New questions this raises

1. Is this for **one church** or a **multi-church product**? Multi-tenancy, billing, and support change the scope enormously.
2. Do you need **simultaneous real-time editing**, or is asynchronous preparation/review with comments and locks enough?
3. Must the website do **full slide design**, or only planning/review/approval?
4. Is the product **commercial/proprietary**, **open source**, or **internal**? This decides FreeShow vs native.
5. Do you need **video uploads/transcoding** on the website, or only images and links to existing media?
6. Who is on the team: desktop/C# developers, web/full-stack developers, or both?

---

## Bottom line

- **Best language/stack for the presenter:** C#/.NET 10 + Avalonia 12, with a separate output-host process and a browser-based stage/remote. FreeShow/Electron is the fastest alternative if GPL and Electron weight are acceptable.
- **Best way to ship quickly:** FreeShow (or a simplified fork), because it already has the multi-output/stage/remote/import features; accept Electron weight and GPL.
- **Best dual-projector approach:** hardware 1×2 HDMI splitter for the fixed stacked pair; implement an app-level mirror group for flexibility; do not depend on Windows clone.
- **Minimum product:** songs, service plan, preview/live, mirrored audience output, stage output, themes, images, scripture, EasyWorship import, autosave/recovery, remote.
- **If team web preparation is required:** add a cloud planning plane (web app + API + Postgres + object storage), publish immutable service snapshots, and keep a fully offline-capable desktop presenter. This is the Proclaim model and it roughly doubles the product scope.
- **Most important engineering decision:** isolate the live output from the control UI and make it recoverable. That is what will make it feel more reliable than ProPresenter.
