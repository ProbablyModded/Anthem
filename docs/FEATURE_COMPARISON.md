# Anthem feature inventory and competitive comparison

**Snapshot:** 2 December 2026. This replaces the comparison tables in `FEATURE_GAPS.md` (now a pointer to this file) and the competitor section of `docs/ANTHEM_STATUS_AND_COMPETITIVE_GAPS.md`.

**How this was built.** The Anthem inventory comes from the source in this repository (server routes, shared types, web pages, presenter IPC and components), cross-checked against `README.md`, `PLAN.md`, `ARCHITECTURE.md` and the old `FEATURE_GAPS.md`. "Built" means the code is there. It does not mean it has passed a real Sunday on the booth PC: the hardware pass is still open (see `PLAN.md`). Competitor features come from each vendor's own pages, release notes and docs as read on 2 December 2026 (sources at the end), plus long-standing features that are documented elsewhere and widely known. Where a page did not say, the cell says `?`.

**Products compared**

| Product | Kind | Current version seen | Price |
|---|---|---|---|
| **Anthem** | Self-hosted, open source (AGPL) | v0.2.0 + main | Free |
| **ProPresenter** (Renewed Vision) | Commercial presenter | 22.1 (1 Dec 2026) | $289 per seat per year |
| **EasyWorship** | Commercial presenter | 8.1.116 (9 Nov 2026) | from about $17.50/user/month |
| **Proclaim** (Logos/Faithlife) | Commercial, cloud presenter | Proclaim 4 | $24.99 to $92.99/month, unlimited seats |
| **MediaShout** | Commercial presenter | 7.x (Windows) | not shown on current pages; Plus membership optional |
| **Planning Center Services** (+ Music Stand) | Commercial planning and scheduling (no projection) | 2026 | $0 to $239/month; Music Stand $5 to $10/month add-on |
| **FreeShow** (ChurchApps) | Open source presenter | 1.6.7 (21 Oct 2026) | Free |
| **OpenLP** | Open source presenter | 3.1.7 (Feb 2025; 4.0 in development) | Free |

---

## Part 1: Anthem inventory (what is in the code today)

### Server (`apps/server`, Fastify + SQLite, Docker or Windows server app)
- **Setup and accounts:** first-run `/setup` page (no default password, setup code for remote setup), roles admin / editor / viewer / musician, password change, admin-created accounts, one-hour reset links, TOTP 2FA. No SMTP email.
- **Services:** create, duplicate, templates, weekly repeats (up to 12), Pre-service / Warm-up / Service / Post-service sections, copy pre to post, item types song / scripture / media / slides / note, reorder, item and slide notes.
- **Review and publishing:** comments with `@mentions` and notifications, status (Draft / In review / Ready), ready checklist, multi-person sign-off, immutable published snapshots, version history with diff and restore, read-only share links, live sync that auto-publishes saved changes (optional "require sign-off").
- **Realtime co-editing:** presence avatars, who is on which item/slide/element, change feed (`/api/events`), three-way property merge (`packages/shared/src/merge.ts`).
- **Songs:** library with sections, chord charts, key, tempo, CCLI and copyright; forgiving search (title, lyrics, author, CCLI); arrangements with repeats; built-in transposition into all 12 keys; seeded public-domain hymns; import of ProPresenter 4/5/6 XML and 7 `.pro`, SongSelect `.usr` and `.txt`, ChordPro, chord-over-lyrics text; merge into an existing song by CCLI number; song files (PDF charts) per CCLI number.
- **Bibles:** import JSON, simple/meta XML, Zefania XML; API.Bible translations with the church's own key (live, never stored); reference lookup, chapter browse, full-text search, add passage to a service. No translation ships with Anthem.
- **Media:** image / video / audio / PDF upload, FFmpeg transcode to 1080p H.264, alpha to VP9/WebM, thumbnails, nested folders, tags, search, sort, bulk move/tag/delete, usage view, replace, trim points, 11 built-in motion and still backgrounds.
- **Themes and fonts:** theme editor (create, edit, restore built-ins), custom font upload.
- **Presentation import:** PDF as full-bleed slides; PPTX as editable slides (text styling, pictures, basic shapes, per-slide backgrounds, notes, order, transitions), with LibreOffice picture fallback for charts, SmartArt, tables and freeform art.
- **Signage:** studio with reusable layouts, looping playlists and signs; elements: playlist, text, media, QR, Wi-Fi QR, clock, weather, calendar, web page; screens with six-digit pairing; public TV manifests.
- **Live relay:** presenter pushes live state; SSE for `/stage`, `/band` and the public audience page.
- **Audience:** public `/live/<token>` page with current/next lyrics, polls with voting, prayer requests, connection cards and questions (inbox, mark handled, show on screen, CSV).
- **Band:** `/band` services and songs for musicians, band key per service, shared arrangement edits, chart edits, PDF upload, key requests to the booth.
- **Podcast:** sermon episodes, public RSS feed.
- **Spotify:** OAuth, device choice, per-service playlist, auto play and pause by service section.
- **Reports:** CCLI reporting: songs actually shown (offline-safe), one report per service after a delay, admin review, mark reported or send through an adapter, CSV per song and copy type (`docs/CCLI_REPORTING.md`).
- **Admin and ops:** API tokens, signed webhooks with test, audit log, monitoring (uptime, memory, sizes, counts), diagnostics JSON, full backup zip (DB, media, fonts, song files), staged restore, restore-drill test, server-to-server sync of published services.
- **Tests:** unit tests in `packages/shared`, server integration, end-to-end publish-to-offline-cache, restore drill, presenter core.

### Web app (`apps/web`)
Dashboard, Service Editor (plan, filmstrip, canvas, inspector, comments, media bank, add-item dialog, arrangement editor, image editor), Songs, Bible, Media, Themes, Signage manager and studio, Users, Settings, Setup, Share view, Audience page, `/stage` tablet confidence view (live tab and Chords tab with local transposition), `/band`. Mobile layout with Plan / Canvas / Design tabs. Service worker for offline cold start; offline draft queue.

**Slide designer:** 1920×1080 canvas; text, images, shapes; drag, resize, rotate, layers, lock; multi-select, group, align, distribute; grid, snap, smart guides; outline, shadow, opacity; shrink-to-fit with overflow warning; image crop, adjustments, masks, blend modes, chroma key; gradient and video backgrounds; entrance animations; fade/cut/slide/zoom transitions; per-slide auto-advance; dynamic text variables (clock, date, service, item, slide, index, total, countdown); plain-text mode with `//` separators; undo/redo; autosave.

### Presenter (`apps/presenter`, Electron; Windows installer and Store package; Mac and Linux targets configured but not built or tested)
- Sign-in, auto-load next/saved published service, 5-second publish watch, background media download, stage updates while live with Apply now, full offline cache with Downloaded tab.
- Presentation console (Cue-style) and embedded Service Editor (same web build via local proxy).
- Flow workspace (whole service as slides or lyrics), single-item view, audience preview, lyric scroll, arrangement panel.
- Outputs: multiple displays, Audience or Clean feed role per display, scale/offset/safe area, colour/tint, edge blend, four-corner keystone, test patterns, identify displays, per-display reconcile on plug/unplug, watchdog, video sound on one chosen output.
- Live controls: Go live, next/prev, black (hides overlays too), clear, quick screens, alert banner, lower thirds, ticker, logo screen/bug, countdown, Next Verse, stage messages, global layout overrides.
- Stage window with layouts and toggles (clock, countdown, notes, chords).
- LAN stage and remote pages with access key and QR pairing; Stream Deck / Companion HTTP commands and status; Web MIDI learn; OSC listener (UDP 9000); OSC lighting cues out.
- Audio playlist with crossfade, fades, loop, volume, manual and automatic ducking; Spotify control.
- Sermon recording from the mic, written to disk as it records, upload later.
- Audience panel (polls, join link, poll/result slides, inbox).
- SongSelect panel: CCLI's own site in an embedded window, "Add this song" imports lyrics, chords as text and PDFs.
- Safety: single-instance lock, quit-while-live confirmation, live-state restore after a control-window crash, crash log, copy diagnostics.

### Signage player (`apps/android-tv`)
Kotlin WebView wrapper with pairing and a boot receiver. Reconnect and start-on-boot reliability are still unverified.

---

## Part 2: Feature matrix

Key: ✅ has it · ◐ partial or limited · ❌ no · `?` not confirmed from current sources · — not that kind of product.

### Presenting and outputs

| Feature | Anthem | ProPresenter | EasyWorship | Proclaim | MediaShout | PCO Services | FreeShow | OpenLP |
|---|---|---|---|---|---|---|---|---|
| Multiple outputs, different content per output | ◐ mirrored + clean feed | ✅ | ✅ main + alternate | ✅ | ✅ | — | ✅ | ◐ |
| Stage / confidence display | ✅ | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ |
| Phone/tablet remote | ✅ web | ✅ app | ✅ iOS/Android/Watch | ✅ app | ✅ | — | ✅ web | ✅ web + apps |
| Lower thirds, tickers, overlays | ✅ | ✅ props, looks | ◐ | ◐ | ✅ | — | ✅ | ❌ |
| Multiple timers and clocks | ◐ one countdown + variables | ✅ | ✅ | ✅ | ✅ | — | ✅ | ❌ |
| Edge blend / keystone / per-output colour | ✅ | ✅ | ❌ | ❌ | ❌ | — | ◐ | ❌ |
| Video sound routed to a chosen audio device | ◐ one output, default device | ✅ | ✅ | ✅ | ✅ | — | ✅ audio routing | ✅ |
| Live camera / video input on screen | ❌ | ✅ | ✅ NDI in | `?` | ◐ | — | ✅ | ❌ |
| NDI output | ✅ (needs the free NDI Runtime; clean feed, key + fill, no audio yet) | ✅ | ✅ | ✅ | ❌ | — | ✅ | ❌ |
| SDI / DeckLink output, alpha key | ❌ (alpha video in browser only) | ✅ | ❌ | ✅ alpha + SDI | ❌ | — | ✅ | ❌ |
| Built-in streaming (RTMP) | ❌ | ◐ Resi | ❌ | ✅ | ❌ (OBS) | — | ✅ | ❌ |
| Offline operation of the booth | ✅ full snapshot | ✅ | ✅ | ✅ downloaded | ✅ | — | ✅ | ✅ |
| Song reflow (lines per slide) | ◐ text mode + max-line clamp | ✅ Reflow editor | ✅ (8.1) | ✅ | ◐ | — | ✅ | ✅ |
| Text animations, transitions | ✅ entrance + 4 transitions | ✅ text animations (22) | ✅ | ✅ lyric animations | ✅ | — | ✅ | ◐ |
| Macros / one-click cue sequences | ◐ per-slide OSC cue, auto-advance | ✅ macros, slide actions | ◐ | ◐ | ✅ cues | — | ✅ actions | ❌ |
| Timecode / timeline playback | ❌ | ✅ | ❌ | ❌ | ❌ | — | ✅ LTC | ❌ |
| MIDI in | ✅ Web MIDI learn | ✅ + DMX | ✅ | ✅ in/out | ❌ | — | ✅ | ❌ |
| OSC / Companion / Stream Deck | ✅ | ✅ | ◐ | ◐ | ❌ | — | ✅ | ◐ API |
| Public API / webhooks | ✅ tokens + signed webhooks | ✅ API | ❌ | ❌ | ❌ | ✅ API | ✅ | ✅ remote API |

### Content: songs, scripture, media

| Feature | Anthem | ProPresenter | EasyWorship | Proclaim | MediaShout | PCO Services | FreeShow | OpenLP |
|---|---|---|---|---|---|---|---|---|
| Official SongSelect integration | ◐ embedded CCLI site in presenter, file import | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ |
| Automatic CCLI usage reporting | ◐ shown-song tracking, per-service reports, review and mark reported; sending needs CCLI partner access | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ◐ |
| Bundled song database | ◐ public-domain hymns | ❌ | ✅ 500k+ via SongSelect | ✅ Hymnbase | ✅ default library | ❌ | ❌ | ❌ |
| Chord charts and transposition | ✅ all 12 keys | ◐ | ❌ | ◐ | ❌ | ✅ | ✅ | ◐ |
| Bundled Bible translations | ❌ import or API.Bible key | ✅ many (licensed) | ✅ 90+ | ✅ | ✅ 70 | — | ✅ download | ✅ download |
| Second-language / dual lyrics | ❌ | ✅ | `?` | `?` | `?` | — | ✅ | ✅ |
| Built-in motion background library | ◐ 11 | ✅ ProContent | ✅ premium media | ✅ 15,000+ | ✅ Shift Worship, Unsplash, Pixabay | — | ◐ | ❌ |
| PowerPoint with full fidelity | ◐ editable PPTX (no animations); pictures via LibreOffice | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ drives PowerPoint/Impress |
| Import from other worship tools | ◐ ProPresenter, SongSelect, ChordPro | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ many | ✅ many (OpenLyrics, EasyWorship, ProPresenter…) |
| MultiTracks / rehearsal audio | ❌ | ✅ | ❌ | ✅ | ❌ | ✅ | ❌ | ◐ backing tracks |
| Curriculum / kids content import | ❌ | ✅ (22) | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| AI: voice-to-scripture, prompt-to-slides | ❌ | ❌ | ❌ | ❌ | ❌ | `?` | ✅ opt-in (1.6.6) | ❌ |

### Planning, teams and collaboration

| Feature | Anthem | ProPresenter | EasyWorship | Proclaim | MediaShout | PCO Services | FreeShow | OpenLP |
|---|---|---|---|---|---|---|---|---|
| Edit from any browser | ✅ | ◐ cloud editor seats | ❌ (Planning beta) | ✅ | ❌ | ✅ | ❌ | ❌ |
| Simultaneous co-editing | ✅ presence + merge | ✅ cloud workspaces (22) | ❌ | ✅ | ❌ | ✅ | ◐ cloud sync | ❌ |
| Comments, approvals, version history | ✅ | ❌ | ❌ | ◐ | ❌ | ◐ | ❌ | ❌ |
| Planning Center import / sync | ❌ | ✅ | ◐ (planned) | ✅ | ❌ | — | ✅ | ✅ |
| Volunteer scheduling, blockouts, reminders | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Email notifications / invites | ❌ in-app only | — | — | ✅ | — | ✅ | — | — |
| Musician tablet charts | ✅ `/band` | ◐ stage | ❌ | ◐ | ❌ | ✅ Music Stand | ◐ | ◐ stage |
| Annotations, page-turn pedal, linked page turns | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ Music Stand | ❌ | ❌ |
| Unlimited seats at no cost | ✅ | ❌ | ❌ | ✅ (paid plan) | ❌ | ❌ | ✅ | ✅ |

### Church engagement and operations

| Feature | Anthem | ProPresenter | EasyWorship | Proclaim | MediaShout | PCO Services | FreeShow | OpenLP |
|---|---|---|---|---|---|---|---|---|
| Lobby signage with widgets | ✅ studio + Android TV | ◐ ProDisplay (separate) | ❌ | ✅ Fire TV / Apple TV / browser | ❌ | ❌ | ❌ | ❌ |
| Audience phone page (lyrics, polls, prayer, cards) | ✅ | ❌ | ❌ | ◐ | ❌ | ◐ public plans | ❌ | ❌ |
| Sermon recording and podcast RSS | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Spotify pre-service | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Backup / restore / audit / 2FA | ✅ | ◐ cloud backup | ◐ | ✅ cloud | ◐ | ✅ | ◐ | ◐ |
| Signed installer and auto-update | ❌ unsigned, no updater | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ |
| Windows / Mac / Linux | Windows (+ Docker server); Mac/Linux untested | Win, Mac | Win, Mac (8.0) | Win, Mac, web | Windows | Web, iOS, Android | Win, Mac, Linux | Win, Mac, Linux |
| Interface languages | English only | several | `?` | `?` | `?` | `?` | many | many |

---

## Part 3: Anthem's gaps, ranked by how often churches would care

The ranking weighs how many churches use the feature every week, and whether a church would choose another product because Anthem lacks it.

| # | Gap | Why churches care | Who has it | Effort for Anthem |
|---|---|---|---|---|
| 1 | **Automatic CCLI usage reporting and an official SongSelect link** | Nearly every church that sings licensed songs must report usage. Anthem has a CSV report and a SongSelect import that drives CCLI's site in an embedded browser, which can break when the site changes and raises terms-of-use risk. | ProPresenter, EasyWorship, Proclaim, MediaShout, PCO | Needs a CCLI partnership (see `CCLI_PARTNERSHIP.md`). Until then, a guided "submit this report" step. |
| 2 | **Planning Center Services import** | Around 78,000 churches plan in PCO. Many want their presenter to pull the plan rather than replace PCO. | ProPresenter, Proclaim, FreeShow, OpenLP (EasyWorship planned) | Medium: PCO has a public OAuth API; map plan items to Anthem services. |
| 3 | **Bundled Bible translations** | Scripture is on screen every Sunday. A new install has no Bible until someone imports a file or gets an API.Bible key. | All commercial tools; FreeShow and OpenLP download in-app | Small: ship public-domain KJV, WEB and ASV, and add a one-click download list. |
| 4 | **Signed installer, auto-update, tested Mac build** | Volunteers hit SmartScreen warnings and manual updates; Mac booths are common. | All competitors | Store MSIX is in progress (`docs/WINDOWS_SIGNING.md`); updater is in `PLAN.md`. Mac needs a build and test pass. |
| 5 | **NDI input (camera) and NDI audio** | Most churches now livestream. NDI video output shipped on 2 December 2026 (presenter Setup → NDI output); it sends no audio yet and there is no NDI or camera input. | ProPresenter, EasyWorship, Proclaim, FreeShow | Medium: audio needs a capture of the output's sound; input needs a receiver in the output window. |
| 6 | **Full-fidelity PowerPoint** | Pastors and announcements still arrive as PowerPoint. PDF loses animation. **2026-12-03: PPTX now imports as editable slides with per-slide picture fallback via LibreOffice.** Left: animations/builds, charts and SmartArt as editable objects, mixed styles within one text box. | All except PCO | Remaining work is small. |
| 7 | **Built-in media library** | Small churches have no designer and expect backgrounds and countdowns out of the box. | ProPresenter, EasyWorship, Proclaim, MediaShout | Small to medium: curate a larger free (CC0) pack, or Unsplash/Pixabay search like MediaShout. |
| 8 | **Different content per output** (e.g. lyrics on main, lower third only on stream) | Common in churches with a livestream or side screens. Anthem mirrors plus a clean feed. | ProPresenter, EasyWorship, Proclaim, FreeShow | Medium: per-role layer rules in the renderer. |
| 9 | **Migration imports** (OpenLyrics, EasyWorship, OpenLP, MediaShout) | Every switching church brings a song library. Anthem imports ProPresenter and SongSelect files only. | OpenLP, FreeShow, ProPresenter | Small per format. |
| 10 | **Song reflow / lines per slide** | Operators want 2 or 4 lines per slide without editing every song. | ProPresenter, EasyWorship 8.1, FreeShow, OpenLP | Small: per-song and per-service lines-per-slide setting on slide generation. |
| 11 | **Dual-language lyrics and scripture** | Important in multilingual congregations. | ProPresenter, FreeShow, OpenLP | Medium. |
| 12 | **Multiple timers, props, macros** | Producers want several clocks (sermon, segment) and one-button cue sets. | ProPresenter, FreeShow, MediaShout | Small to medium. |
| 13 | **Audio output device choice** | Booths often send video sound to a mixer interface, not the default device. | Most presenters | Small: `setSinkId` per output. |
| 14 | **Music Stand extras on `/band`** | Annotations, foot-pedal page turns, linked page turns, rehearsal audio. | PCO Music Stand | Small to medium each. |
| 15 | **Email notifications and invites** | Teams expect an email when a service needs review or an account is created. | PCO, Proclaim | Small: optional SMTP settings. |
| 16 | **Volunteer scheduling** | PCO's core feature; most churches already use PCO for it. | PCO | Large. Better to integrate (gap 2) than to rebuild. |
| 17 | **Interface languages** | Matters outside English-speaking churches. | FreeShow, OpenLP, ProPresenter | Medium (string extraction). |
| 18 | **SDI, timecode, DMX, built-in RTMP** | Larger production churches only. | ProPresenter, FreeShow, Proclaim | Large, hardware-bound. |
| 19 | **AI helpers** (voice-to-scripture, prompt-to-slides, live captions or translation) | New; FreeShow shipped it in October 2026. Interest is growing but few churches depend on it. | FreeShow | Medium; opt-in only. |

**Not a feature gap, but the biggest real risk:** most of Anthem's output features have not been proven on the booth PC with two projectors, and the Android TV player's reconnect and boot behaviour is unverified. Competitors' equivalent features are field-tested. Closing the hardware pass in `PLAN.md` matters more for a first church than any row above.

---

## Part 4: Where Anthem is ahead

1. **One free, self-hosted suite.** Planning, slide design, presentation, signage, band charts, audience page and podcast in one AGPL product with unlimited users. The closest commercial set (ProPresenter + ProDisplay + PCO Services + Music Stand) costs several hundred dollars a year per seat plus a monthly plan.
2. **Review and publish workflow.** Comments with mentions, ready checklist, multi-person sign-off, version diff and restore, and share links. No presenter in this list has an approval workflow; PCO has only part of it.
3. **Realtime co-editing in the browser with an offline booth.** Proclaim and ProPresenter 22 have cloud co-editing, but both depend on the vendor's cloud. Anthem does it on the church's own server, and the booth still runs from a local snapshot if the network fails.
4. **Signage built in.** A layout studio with playlists and live widgets (weather, calendar, Wi-Fi QR, clock, web page) plus a paired Android TV player. Only Proclaim includes signage; ProPresenter sells ProDisplay separately.
5. **Audience engagement.** Live lyrics on phones, polls, prayer requests, connection cards and questions with an inbox and show-on-screen. None of the others combine all of these.
6. **Musician tools without an add-on.** `/band` gives charts in the service order and band key, transposition into all 12 keys with correct spelling, shared arrangement edits and key requests to the booth, live-following the presenter. This is close to PCO Music Stand, which is a paid add-on.
7. **Open integration surface.** API tokens, signed webhooks, OSC in and out, Web MIDI, Companion/Stream Deck HTTP, and server-to-server sync. Only ProPresenter and FreeShow come close.
8. **Projection engineering.** Edge blend, keystone warp, per-display colour and safe-area guides; only ProPresenter matches this.
9. **Operational care.** One-click backup and staged restore with an automated restore drill, audit log, TOTP 2FA, monitoring and diagnostics, all self-hosted.
10. **Small touches others lack.** Spotify pre-service playlists tied to service sections, sermon recording straight to a podcast feed, dynamic text variables, Next Verse catch-up, and the alert banner for nursery calls.

---

## Appendix A: runtime performance risk of possible additions

Carried over from the old `FEATURE_GAPS.md`.

| Rank | Feature group | Runtime cost | Why |
|---|---|---|---|
| 1 | Broadcast stack: NDI, SDI/DeckLink, RTMP, recording, virtual screens, camera input | Severe | Per-frame conversion, encoding, network bandwidth, and extra GPU/CPU work while presenting |
| 2 | Multiple independent video outputs, alpha video, 4K video | High | Each output window has its own Chromium renderer and decoders |
| 3 | Heavy compositing: blur, blend modes, masks, chroma keying, edge blending, warping | High | Per-frame GPU/CPU work; 4K makes it worse |
| 4 | Huge media library, built-in asset library | Medium to high at startup/browse | Indexing, thumbnails, disk I/O, memory |
| 5 | Realtime collaboration and cloud media sync | Low for metadata; high for continuous media sync | Polling metadata is cheap; continuous media sync is not |
| 6 | Advanced animations and transitions | Medium | More per-frame compositing |
| 7 | Bible search and parallel translations | Low to medium | Use SQLite FTS and lazy-load translations |
| 8 | Audio playback, ducking | Low CPU, high timing sensitivity | Glitches are a reliability issue |
| 9 | Importers (PPTX, PDF, SongSelect, other tools) | Negligible at runtime | Cost is during import |
| 10 | Stage/remote pages, test patterns, hot-plug recovery, updater | Negligible | Event handling or one-time work |

A 1080p lyrics-and-images service is light. Live video encoding, alpha or 4K video, or several independent video outputs turn the presenter into a broadcast system: keep those optional and test on the church PC.

## Appendix B: sources (read 2 December 2026)

- ProPresenter: [all features](https://renewedvision.com/propresenter/all-features), [release notes](https://renewedvision.com/propresenter/release-notes)
- EasyWorship: [release notes](https://downloads.easyworship.com/software/release-notes), [what's new](https://www.easyworship.com/software/whatsnew)
- Proclaim: [product page](https://proclaim.logos.com/), [features](https://proclaim.faithlife.com/features), [Capterra listing](https://www.capterra.com/p/265496/Proclaim/)
- MediaShout: [what MediaShout can do](https://mediashout.com/docs/mediashout-7-user-guide/getting-started/what-mediashout-can-do), [v7.6.3 changes](https://support.mediashout.com/969104-)
- Planning Center: [Services](https://planningcenter.com/services), [Music Stand](https://planningcenter.com/musicstand), [Services blog](https://www.planningcenter.com/blog/tags/services)
- FreeShow: [GitHub releases](https://github.com/ChurchApps/FreeShow/releases)
- OpenLP: [home](https://openlp.org/), [blog](https://openlp.org/blog)

Proclaim's and MediaShout's pages give fewer specifics than the others, so some of their cells rely on long-standing documented features; cells marked `?` were not confirmed.
