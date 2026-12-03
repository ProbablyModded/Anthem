# Anthem feature inventory and competitive gap scan

**Snapshot:** 3 December 2026, code at `ea87c96` on `main`. This is the extended scan: it replaces the 2 December version of this file, which covered seven products in one matrix. `FEATURE_GAPS.md` still points here, and the competitor section of `docs/ANTHEM_STATUS_AND_COMPETITIVE_GAPS.md` stays superseded.

**How this was built.** The Anthem side comes from the source in this repository (server routes, shared types, web pages, presenter IPC and components) and the last four commits (NDI output, Planning Center, PowerPoint import, CCLI reporting). "Built" means the code is there; it does not mean it has run a real Sunday on the booth PC (the hardware pass in `PLAN.md` is still open). Competitor facts come from vendor pages, release notes, changelogs and directory listings read on 3 December 2026 (sources in Appendix B). Where a page did not say, the cell says `?`. Third-party listings (Capterra, AlternativeTo, faith.tools) are marked as such and are weaker evidence than vendor pages.

**Standing decisions this scan respects** (they are not counted as gaps, see Part 4):
- No Bible translation ever ships with Anthem.
- The 11 built-in backgrounds are final; no bundled media pack.
- The repository is private. "Open source" below describes the AGPL licence, not public distribution.

---

## Products compared

### Presentation software

| Product | Kind | Version seen | Price | Platforms |
|---|---|---|---|---|
| **Anthem** | Self-hosted suite (server + web + Windows presenter + Android TV player) | v0.2.0 + main | Free | Server: Docker or Windows; editor: any browser; presenter: Windows (Mac/Linux configured, untested) |
| **ProPresenter** (Renewed Vision) | Commercial presenter | 22.1, 1 Dec 2026 | $289 per seat per year; 11+ seats enterprise | Windows, macOS 14+ |
| **EasyWorship** | Commercial presenter | 8.1.116, 9 Nov 2026 (Mac 8.0.44, Apr 2026) | subscription | Windows, Apple Silicon Mac (since Apr 2026) |
| **Proclaim** (Faithlife/Logos) | Commercial, cloud-first presenter | Proclaim 4 | monthly plans, unlimited seats, 14-day trial | Windows, Mac; editing from browser, iOS, Android |
| **MediaShout** | Commercial presenter | 7.x | not shown | Windows |
| **WorshipTools Presenter** | Freemium presenter | 2026 | Free forever; paid plan for stage display, remote, multiple outputs, unlimited motion | Windows 10+, macOS 13+ |
| **FreeShow** (ChurchApps) | Open source presenter | 1.6.7, 21 Oct 2026 | Free | Windows, Mac, Linux |
| **OpenLP** | Open source presenter | 3.1.7, 16 Feb 2026 | Free | Windows, Mac, Linux, FreeBSD |
| **Quelea** | Open source presenter | 2024.0 (no newer release) | Free | Windows, Mac, Linux (snap) |
| **Holyrics** | Free presenter (Brazil) | 2026 | Free | Windows; mobile companion app |
| **VideoPsalm** | Free presenter | 1.x | Free | Windows |
| **SongShow Plus** | Legacy commercial presenter | listed on Capterra 2026 | `?` | Windows |

### Adjacent tools churches use alongside a presenter

| Product | What it covers | Relevance to Anthem |
|---|---|---|
| **Planning Center Services + Music Stand** | Planning, volunteer scheduling, charts for musicians; Music Stand 6 shipped 17 Nov 2026 | Anthem imports PCO plans; `/band` overlaps Music Stand |
| **Church Center** (Planning Center) | Member app: giving, groups, events and payments, kids check-in, livestream and sermons, push notifications, directory | Outside Anthem's scope; integrate, don't rebuild |
| **Resi** | Streaming platform from $99/month; multi-destination 1080p, multisite decoders, analytics; "ProPresenter Stream" plugin; automated subtitles add-on | Anthem can feed it via NDI; no integration |
| **Wordly, spf.io** | Live AI captions and translation of the sermon to attendees' phones (QR code) and room screens; Wordly 60+ languages sold by hours, spf.io 100+ languages and translates ProPresenter slides | Anthem already has a phone audience page that could carry captions |
| **OBS plugins** (Bible verse overlay dock, others) | Free scripture overlays inside OBS for livestream-only churches | Shows demand for stream-only lower thirds |

---

## Part 1: Anthem inventory (what is in the code today)

New since the 2 December snapshot are marked **(new)**.

### Server (`apps/server`, Fastify + SQLite, Docker or Windows server app)
- **Setup and accounts:** first-run `/setup` (no default password), roles admin / editor / viewer / musician, admin-created accounts, one-hour reset links, TOTP 2FA, **sign in with Planning Center for linked accounts (new)**. No SMTP email, no SSO beyond Planning Center, no passkeys.
- **Services:** create, duplicate, templates, weekly repeats, Pre-service / Warm-up / Service / Post-service sections, item types song / scripture / media / slides / note, item and slide notes.
- **Review and publishing:** comments with `@mentions`, status (Draft / In review / Ready), ready checklist, multi-person sign-off, immutable published snapshots, version diff and restore, read-only share links, live sync that auto-publishes saved changes.
- **Realtime co-editing:** presence, who is on which item/slide/element, change feed, three-way property merge.
- **Songs:** sections, chord charts, key, tempo, arrangements, transposition into all 12 keys, seeded public-domain hymns, ranked search; import of ProPresenter 4–7, SongSelect `.usr`/`.txt`, ChordPro, chord-over-lyrics text; **full CCLI metadata on songs (writers, copyright holders, administrators, year, themes) (new)**.
- **Planning Center (new):** church-wide connection by personal access token or OAuth (PKCE, refresh, revoke); rate-limit-aware JSON:API client; import a Services plan into an Anthem service (sections mapped, songs matched by CCLI then title, optional new songs from arrangement lyrics, other items as notes, team kept in meta). Import is one-way and one-time per plan: no re-sync, no attachments or media, nothing written back.
- **CCLI reporting (new):** songs that actually reached the audience screens are tracked (offline-safe queue on the booth, plus the live relay); one report per service after a set delay, in CCLI's categories (Print, Digital, Record, Translate, Stream); admin review, edit, skip, mark reported; CSV per song; hourly scheduler and admin notifications. Sending is manual through reporting.ccli.com; the `ccli-api` adapter is a placeholder because CCLI's automatic reporting is partner-only.
- **Bibles:** import JSON, XML, Zefania; API.Bible with the church's own key (looked up live, never stored); reference lookup, chapter browse, full-text search; scripture reflow by lines per slide. No translation ships (by decision).
- **Media:** image / video / audio / PDF upload, FFmpeg transcode, alpha to VP9/WebM, thumbnails, nested folders, tags, bulk actions, usage view, trim points, 11 built-in backgrounds (final).
- **Presentation import (new):** `.pptx` rebuilt as editable slides (text styling inherited through layout/master/theme, pictures with crop, basic shapes, colour/gradient/picture backgrounds, order, hidden slides skipped, speaker notes, transitions and timings); slides with charts, SmartArt, tables or freeform art become a picture when LibreOffice is installed; whole-deck picture mode. PDF as full-bleed slides. Old `.ppt`, Keynote and Google Slides are not supported.
- **Signage, live relay, audience page, band, podcast, Spotify, admin and ops:** as in the 2 December snapshot (signage studio with widgets and Android TV pairing; SSE relay; `/live/<token>` with lyrics, polls, prayer, connection cards, questions; `/band`; podcast RSS; Spotify by service section; API tokens, signed webhooks, audit log, monitoring, backup zip, staged restore, restore drill, server-to-server sync).

### Web app (`apps/web`)
Dashboard (**with Planning Center import dialog (new)**), Service Editor with slide designer (1920×1080 canvas, layers, groups, guides, masks, blend modes, chroma key, animations, transitions, dynamic text variables, plain-text mode), Songs, Bible, Media, Themes, Signage, Users, Settings (**CCLI reporting and Planning Center panels (new)**), Audience page, `/stage` tablet view, `/band`. Mobile layout; service worker and offline draft queue. English only.

### Presenter (`apps/presenter`, Electron, Windows)
- Offline published snapshot, 5-second publish watch, Cue-style console, embedded Service Editor, Flow workspace.
- Outputs: multiple displays with Audience or Clean feed role, scale/offset/safe area, colour, edge blend, keystone, test patterns, hot-plug reconcile, watchdog, video sound on one output (default device only).
- **NDI output (new):** audience output as an NDI source (name, size, frame rate, clean feed, key + fill), through the user-installed NDI Runtime loaded with koffi; no audio; no NDI input.
- Live controls: black, clear, quick screens, alert banner, lower thirds, ticker, logo, one countdown, Next Verse, stage messages, layout overrides.
- Stage window with layouts (clock, countdown, notes, chords); LAN stage and remote pages with QR pairing; Companion/Stream Deck HTTP; Web MIDI learn; OSC in (UDP 9000) and OSC cues out.
- Audio playlist with crossfade and ducking; Spotify; sermon recording from the mic to disk.
- SongSelect panel (CCLI's site embedded, "Add this song"); **shown-song queue for CCLI reporting (new)**.
- Safety: single-instance lock, quit-while-live confirmation, live-state restore after a crash, crash log. No auto-update; installer unsigned until the Store MSIX ships.

### Signage player (`apps/android-tv`)
Kotlin WebView wrapper with pairing and boot receiver; reconnect and boot reliability unverified.

---

## Part 2: Gaps by area

Each table lists capabilities that matter in the area, what Anthem has, and who has it. **Gap** marks rows that feed the ranking in Part 3.

Key: ✅ has it · ◐ partial · ❌ no · `?` not confirmed.

### 2.1 Songs and lyrics

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Song library, arrangements, search | ✅ | everyone | |
| Chord charts and transposition | ✅ 12 keys | FreeShow, PCO, VideoPsalm (lyrics with chords), WorshipTools (Charts app) | |
| Song reflow: lines per slide without editing each song | ◐ scripture has it; songs only by plain-text `//` breaks and max lines | ProPresenter (Reflow editor), EasyWorship 8.1 (1, 2 or 4 lines, by stanza), FreeShow, OpenLP | **Gap** |
| Official SongSelect search and import | ◐ CCLI site in an embedded window | ProPresenter, EasyWorship, Proclaim, MediaShout, WorshipTools, OpenLP | **Gap** (partner-bound) |
| SongSelect lyric videos | ❌ | WorshipTools (1,500+) | minor |
| MultiTracks / Loop Community import | ❌ | ProPresenter, Proclaim (MultiTracks), WorshipTools (Loop) | minor, partner-bound |
| Dual-language lyrics (two languages on one slide) | ❌ | ProPresenter, FreeShow, OpenLP, VideoPsalm ("bilingual displays"); Proclaim has only workarounds | **Gap** |
| Text animations on lyrics | ✅ entrance + transitions | ProPresenter 22 (by character/word/line), EasyWorship, Proclaim, MediaShout | |
| Large bundled song database | ◐ public-domain hymns | EasyWorship and WorshipTools via SongSelect, VideoPsalm (10,000+), Proclaim | not pursued (licensing) |

### 2.2 Scripture

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Bundled translations | ❌ by decision | ProPresenter, EasyWorship (90+), Proclaim (50+), MediaShout (70), WorshipTools (45+ free), VideoPsalm (300+), FreeShow/OpenLP (download) | excluded (Part 4) |
| Import files, licensed API lookup | ✅ JSON/XML/Zefania, API.Bible key | OpenLP, Quelea (OSIS, Beblia), FreeShow | |
| Formats: OSIS, Beblia, OpenSong, USFM | ❌ | Quelea, OpenLP, FreeShow | **Gap** (small) |
| Parallel translations on one slide | ❌ | ProPresenter, FreeShow, OpenLP | **Gap** (pairs with dual-language) |
| Reference typed into text (`[[John 3:16]]`) | ❌ | Proclaim | minor |
| Voice-to-scripture (detects a spoken reference) | ❌ | FreeShow 1.6.6 (opt-in) | AI (see 2.10) |

### 2.3 Media, video and audio

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Media library with folders, tags, transcode | ✅ | most | |
| Motion background library | ◐ 11, final by decision | ProContent, Proclaim, WorshipTools (500+), MediaShout (Shift Worship) | excluded |
| Stock search (Unsplash, Pixabay) inside the app | ❌ | MediaShout | optional, see Part 4 |
| Video sound to a chosen audio device | ◐ default device only | ProPresenter, EasyWorship, FreeShow (audio routing 1.6.5) | **Gap** |
| HLS / stream URL playback | ❌ | ProPresenter 22 | minor |
| Audio ducking and crossfade | ✅ | FreeShow (sidechain 1.6.6), ProPresenter | |
| Animated stickers / props | ◐ elements, no prop layer | ProPresenter (props, stickers) | see macros |

### 2.4 Stage and confidence displays

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Stage window with layouts, current/next, notes, chords, clock | ✅ | everyone except free WorshipTools tier | |
| Tablet stage over the LAN | ✅ `/stage`, `/band` | ProPresenter, EasyWorship, FreeShow, OpenLP | |
| Stage messages | ✅ | ProPresenter, Holyrics | |
| Several independent timers (sermon, segment, countdown to time) | ◐ one countdown + clock variable | ProPresenter, EasyWorship, Proclaim, FreeShow | **Gap** |
| Video/camera preview on stage | ❌ | ProPresenter, FreeShow | follows camera input |

### 2.5 Outputs, screens, NDI and Blackmagic

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Multiple displays | ✅ | everyone (WorshipTools paid) | |
| Different content per output (lyrics full screen on main, lower third on stream) | ◐ Audience vs Clean feed only | ProPresenter (looks), EasyWorship, Proclaim, FreeShow, WorshipTools ("each with its own layout") | **Gap** |
| Edge blend, keystone, per-output colour | ✅ | ProPresenter; FreeShow partly | Anthem ahead |
| NDI output | ✅ video, key + fill | ProPresenter, EasyWorship, Proclaim, FreeShow, WorshipTools | |
| NDI audio | ❌ | ProPresenter, FreeShow | **Gap** |
| NDI / camera input on screen | ❌ | ProPresenter (video inputs), EasyWorship (NDI capture), FreeShow (camera items, NDI in 1.6.6) | **Gap** |
| SDI / DeckLink with alpha | ❌ | ProPresenter, Proclaim, FreeShow | **Gap** (niche) |
| Open Media Transport (OMT) | ❌ | FreeShow 1.6.6 | watch |
| Syphon / Spout | ❌ | ProPresenter (Syphon) | minor |

### 2.6 Remote and mobile

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Phone/tablet remote | ✅ web, QR pairing | everyone (WorshipTools paid; EasyWorship also Apple Watch) | |
| Native store apps | ❌ web only | ProPresenter, EasyWorship, WorshipTools, Holyrics, OpenLP | low; web is fine |
| Edit services from a phone | ✅ mobile layout | Proclaim (iOS/Android), PCO | |
| Stream Deck / Companion / OSC / MIDI | ✅ | ProPresenter, FreeShow | |

### 2.7 Planning, scheduling and volunteers

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Browser editing with co-editing | ✅ | Proclaim, ProPresenter 22 cloud workspaces, PCO | Anthem ahead (self-hosted) |
| Review, sign-off, version history | ✅ | none of the presenters | Anthem ahead |
| Planning Center plan import | ✅ one-time per plan | ProPresenter (with custom sequences since 21.4), FreeShow (item details), OpenLP | |
| Planning Center re-sync of changed plans, attachments and media | ❌ | ProPresenter (linked Planning Center playlists; long-standing, not re-checked) | **Gap** |
| Volunteer scheduling, blockouts, reminders | ❌ | PCO (auto-schedule from mobile, Oct 2026), Holyrics (team scheduling) | integrate, don't build |
| Email notifications and invites | ❌ in-app only | PCO, Proclaim | **Gap** |
| Musician charts | ✅ `/band` | PCO Music Stand, WorshipTools Charts | |
| Annotations, foot-pedal page turns, linked page turns, dark charts | ❌ | PCO Music Stand (annotation tools Jun 2026, dark mode Oct 2026) | **Gap** |
| Calendar scheduling of presentations | ◐ signage calendar widget | ProPresenter (calendar scheduling), FreeShow (calendar sync) | minor |

### 2.8 Live streaming

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Feed lyrics/graphics into OBS, vMix, switchers | ✅ NDI key + fill, clean feed | ProPresenter, FreeShow, WorshipTools, OBS plugins | |
| Built-in RTMP streaming | ❌ | FreeShow 1.6.5 (bitrate modes 1.6.6), Proclaim, ProPresenter via Resi | **Gap** (low priority) |
| Record an output with audio | ❌ (mic recording only) | FreeShow 1.6.6 | **Gap** |
| Streaming platform hook (Resi, YouTube scheduling) | ❌ | ProPresenter (Resi plugin) | minor |
| Lyrics on the stream only (lower third) | ◐ needs per-output content | ProPresenter, WorshipTools | covered by 2.5 |

### 2.9 Accessibility and translation

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Live lyrics on attendees' phones (large text, own device) | ✅ `/live/<token>` | ◐ PCO public plans; none of the presenters | Anthem ahead |
| Live sermon captions | ❌ | Proclaim (real-time closed captions with sermon transcription), Resi (automated subtitles add-on), Wordly, spf.io | **Gap** |
| Live sermon translation to phones and screens | ❌ | Wordly (60+ languages), spf.io (100+, translates ProPresenter slides); no presenter has it built in | **Gap**, and a chance to lead |
| Interface languages | ❌ English only | Holyrics (~25), FreeShow and OpenLP (many), Proclaim (English, Spanish, Brazilian Portuguese) | **Gap** |
| Screen-reader and keyboard support in the web app | ◐ some `aria-` labels, no audit | `?` for all | **Gap** (small) |
| Accessible fonts and high-contrast themes on audience page | ◐ themes exist | OBS verse dock (Atkinson Hyperlegible) | minor |

### 2.10 AI helpers

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Voice-to-scripture | ❌ | FreeShow 1.6.6 | **Gap** (opt-in) |
| Prompt-to-slides | ❌ | FreeShow 1.6.6 | minor |
| Sermon transcription, searchable audio, summaries | ❌ | Proclaim, Wordly | pairs with captions |
| AI assistants over the data (MCP / connectors) | ◐ public API + webhooks | Planning Center (Claude/ChatGPT connectors, Ask AI, 2026) | **Gap** (small, an MCP server on the existing API) |

### 2.11 Import and export

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| ProPresenter, SongSelect, ChordPro import | ✅ | many | |
| OpenLyrics / OpenLP, EasyWorship, OpenSong, VideoPsalm, Quelea, MediaShout song import | ❌ | OpenLP, FreeShow, Quelea (OpenLyrics), VideoPsalm (OpenSong, EasyWorship, VerseView) | **Gap** (switching churches) |
| PowerPoint as editable slides | ✅ (no animations, no live chart editing) | ProPresenter, EasyWorship, MediaShout, WorshipTools | |
| Keynote, Google Slides | ❌ | WorshipTools (both), ProPresenter (Keynote on Mac) | **Gap** (small for Google Slides via PDF/PPTX export) |
| Kids curriculum import | ❌ | ProPresenter 22 (Amazing curriculum), Proclaim | minor, partner-bound |
| Export songs/services in an open format | ◐ backup zip, CSV | OpenLP (OpenLyrics), FreeShow | **Gap** (small) |

### 2.12 Licensing and reporting

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Track songs actually shown | ✅ offline-safe | ProPresenter, EasyWorship (since 2023), MediaShout, WorshipTools, Proclaim | |
| Automatic submission to CCLI | ◐ manual hand-off; adapter ready | same list (partners) | **Gap** (partner-bound) |
| Streaming licence (CCLI Streaming) categories | ✅ "Stream" copy type | ProPresenter, EasyWorship | |
| Song usage reports for leadership | ◐ CSV | Holyrics (most-played reports), PCO | minor |

### 2.13 Admin and security

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Roles, 2FA, audit log, backups, staged restore | ✅ | Proclaim and PCO (cloud), partly others | Anthem ahead for self-hosted |
| Single sign-on (Google, Microsoft, generic OIDC) | ◐ Planning Center only | PCO, Proclaim (Faithlife account) | **Gap** |
| Passkeys | ❌ | `?` | minor |
| Per-ministry or per-campus permissions | ❌ four global roles | PCO (per service type) | **Gap** (medium churches) |
| Multisite (several campuses, one library) | ◐ server-to-server sync of published services | Resi (multisite playback), PCO, Proclaim | minor |

### 2.14 Platform support and distribution

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Signed installer, no SmartScreen warning | ❌ (Store MSIX in progress) | all commercial; FreeShow, OpenLP | **Gap** |
| Auto-update | ❌ (Store would cover it) | all | **Gap** |
| Mac presenter | ❌ untested | ProPresenter, EasyWorship (since Apr 2026), Proclaim, WorshipTools, FreeShow, OpenLP, Quelea | **Gap** |
| Linux presenter | ❌ untested | FreeShow, OpenLP, Quelea | minor |
| Runs with no install for editors | ✅ browser | Proclaim, PCO | Anthem ahead |
| Signage on TVs | ✅ Android TV (unverified) | Proclaim (Fire TV, Apple TV); ProPresenter via separate ProDisplay | |

### 2.15 Performance and reliability

| Capability | Anthem | Who has it | Gap |
|---|---|---|---|
| Field-tested on real booth hardware | ❌ hardware pass open in `PLAN.md` | all established products | **Biggest risk** |
| Offline booth from a local snapshot | ✅ | ProPresenter, EasyWorship, FreeShow, OpenLP; WorshipTools after sync | |
| Disable unused screens to save rendering | ❌ | ProPresenter 22 | minor |
| Startup and crash telemetry | ◐ crash log, diagnostics copy | ProPresenter, commercial tools | minor |

---

## Part 3: Ranked gaps, impact against effort

**Impact** (1 to 5): how many churches use it every week and whether they would choose another product without it. **Effort**: S is days, M is one to three weeks, L is more, given the current code. **Score** = impact divided by effort weight (S 1, M 2, L 4), used to order rows within the same impact.

### Do first: high impact, small effort

| # | Gap | Impact | Effort | Why, and how in Anthem |
|---|---|---|---|---|
| 1 | **Song reflow: lines per slide for songs** | 5 | S | Every song, every week. `reflowScriptureSlides` already does this for scripture; add a per-song and per-service setting on song slide generation. EasyWorship made it its headline in 8.1. |
| 2 | **Video sound to a chosen audio device** | 4 | S | Booths send video sound to the mixer interface. `setSinkId` on the output's media elements plus a device picker in Setup. |
| 3 | **Migration imports: OpenLyrics (OpenLP, Quelea, FreeShow), EasyWorship, OpenSong, VideoPsalm** | 4 | S each | Every switching church brings a library. OpenLyrics alone covers three free tools. Reuse the song-file import pipeline and CCLI metadata merge. |
| 4 | **Email (SMTP) for invites, resets, review requests and CCLI report reminders** | 3 | S | Reset links and notifications already exist in-app; add optional SMTP settings and send the same events. |
| 5 | **Several timers** (sermon, segment, countdown to a clock time) on stage and outputs | 3 | S | Extend the one countdown to a named list; reuse dynamic text variables. |
| 6 | **More Bible import formats** (OSIS, Beblia, OpenSong, USFM) | 3 | S | Fits the no-bundled-Bibles decision: makes the church's own files easier to bring. |
| 7 | **Accessibility pass on the web app and audience page** | 3 | S | Keyboard order, labels, contrast, a large-text option on `/live`. Low cost, matters for volunteers and attendees. |

### Plan next: high impact, medium effort

| # | Gap | Impact | Effort | Why, and how in Anthem |
|---|---|---|---|---|
| 8 | **Different content per output** (looks) | 5 | M | Lyrics full screen on the main, lower third on the stream, nothing on the side screens during video. Per-role layer rules in `packages/renderer`; unlocks stream-only lyrics over NDI. |
| 9 | **Signed installer + auto-update** (Store MSIX) | 5 | M | Already planned in `docs/WINDOWS_SIGNING.md` and `docs/MICROSOFT_STORE_SUBMISSION.md`; the Store handles updates. |
| 10 | **Live sermon captions and translation on the audience page** | 4 | M | No presenter has this built in; churches pay Wordly or spf.io by the hour. Anthem already streams to phones via SSE on `/live/<token>`; add a caption channel fed by speech-to-text (church's own API key, or a local model on the booth) and optional translation, with an on-screen caption layer. Opt-in. A real differentiator. |
| 11 | **Dual-language lyrics and parallel scripture** | 4 | M | Second-language text per song section and second translation per passage, laid out as two blocks. Important for multilingual congregations; FreeShow, OpenLP and ProPresenter have it. |
| 12 | **Planning Center re-sync** (update an imported service when the plan changes; attachments and media) | 4 | M | Churches edit the plan in PCO until Sunday morning. Store the PCO plan and item ids on import, diff on refresh, pull attachments into the media library. |
| 13 | **NDI audio and NDI/camera input** | 3 | M | Audio: capture the output window's sound into the NDI sender. Input: an NDI receiver or `getUserMedia` camera as a media element. Needed for picture-in-picture and stream graphics. |
| 14 | **Mac presenter build and test pass** | 3 | M | Mac booths are common, and EasyWorship added Apple Silicon in April 2026. Electron targets exist; needs signing, notarisation and a hardware pass. |
| 15 | **Music Stand extras on `/band`** (annotations, foot-pedal page turns, linked page turns, dark charts) | 3 | M | PCO keeps investing here (Music Stand 5 and 6 in Oct and Nov 2026). Pedals send keys, so page turns are small; annotations need storage per user. |

### Worth doing when there is room: medium impact

| # | Gap | Impact | Effort | Notes |
|---|---|---|---|---|
| 16 | Interface languages (start with Spanish and Portuguese) | 3 | M | String extraction across web and presenter. Proclaim chose the same two first. |
| 17 | Single sign-on (Google, Microsoft, OIDC) | 2 | S | Same pattern as Planning Center sign-in. |
| 18 | Macros / one-click cue sets and a prop layer | 3 | M | Builds on OSC cues and auto-advance. |
| 19 | MCP server over the Anthem API | 2 | S | PCO now connects to Claude and ChatGPT; Anthem's token API makes this small. |
| 20 | Per-ministry permissions | 2 | M | Scope editors to service types. |
| 21 | Open export (OpenLyrics songs, service JSON) | 2 | S | Lowers lock-in fears when churches evaluate. |
| 22 | Record an output with audio | 2 | M | Shares capture work with NDI audio. |
| 23 | Voice-to-scripture | 2 | M | Shares speech-to-text with gap 10. |

### Large or niche: only on demand

| # | Gap | Impact | Effort | Notes |
|---|---|---|---|---|
| 24 | Automatic CCLI submission and official SongSelect API | 5 | L, partner | Blocked on CCLI partnership (`CCLI_PARTNERSHIP.md`); Anthem's tracking and adapter are ready. Highest impact, but not in Anthem's hands. |
| 25 | Built-in RTMP streaming | 2 | L | Most churches use OBS or a hardware encoder fed by NDI. |
| 26 | SDI / DeckLink, timecode, DMX | 2 | L | Large production churches only. |
| 27 | Volunteer scheduling | 3 | L | Integrate with PCO instead (gap 12). |
| 28 | Member app (giving, groups, check-in) | 2 | L | Church Center's territory; out of scope. |
| 29 | MultiTracks, Loop, lyric videos, kids curriculum | 2 | L, partner | Partner content deals. |
| 30 | Linux presenter, native store remote apps, Syphon/Spout, HLS playback, OMT | 1 | S–M each | Low demand. |

**Not a feature gap, but still the biggest risk:** the output features have not been proven on the booth PC with two projectors, and the Android TV player's reconnect and boot behaviour is unverified. Closing the hardware pass in `PLAN.md` matters more for a first church than any row above.

---

## Part 4: Gaps excluded by standing decisions

| Area | Competitors | Decision | What Anthem can still do |
|---|---|---|---|
| Bundled Bible translations | EasyWorship 90+, MediaShout 70, Proclaim 50+, WorshipTools 45+, VideoPsalm 300+, FreeShow/OpenLP download lists | No Bibles ever ship | Make import painless: more formats (gap 6), a first-run "add a Bible" step that explains API.Bible and file import. This remains the most visible first-day difference against every competitor. |
| Motion background library | ProContent, Proclaim, WorshipTools 500+, MediaShout (Shift Worship) | The 11 built-in backgrounds are final | Nothing bundled. An optional search of a church-chosen stock source (as MediaShout does with Unsplash and Pixabay) would add no files to Anthem; treat it as a separate decision for Nick. |

---

## Part 5: Where Anthem is ahead

1. **One self-hosted suite** with planning, design, presentation, signage, band charts, audience page and podcast, unlimited users, no subscription. The nearest commercial set (ProPresenter + ProDisplay + PCO Services + Music Stand) costs hundreds of dollars a year per seat plus a monthly plan.
2. **Review and publish workflow** (comments, checklist, sign-off, version diff, share links). No presenter in this scan has one.
3. **Browser co-editing on the church's own server** with an offline booth snapshot. Proclaim and ProPresenter 22 do co-editing through the vendor cloud; WorshipTools syncs but has no web editor.
4. **Audience phone page** with live lyrics, polls, prayer, connection cards and questions. None of the presenters has it, and it is the natural home for captions and translation (gap 10).
5. **Signage built in** with a studio and Android TV pairing; only Proclaim includes signage.
6. **Musician tools** without an add-on (`/band`), close to PCO Music Stand.
7. **CCLI reporting from songs actually shown**, offline-safe, with CCLI's copy categories and review, ready for automatic submission once CCLI allows it.
8. **Projection engineering**: edge blend, keystone, per-display colour; only ProPresenter matches.
9. **Integration surface**: API tokens, signed webhooks, OSC in and out, MIDI, Companion, server-to-server sync, Planning Center OAuth.
10. **Operational care**: backup, staged restore with an automated drill, audit log, 2FA, monitoring.

---

## Appendix A: runtime performance risk of possible additions

| Rank | Feature group | Runtime cost | Why |
|---|---|---|---|
| 1 | Broadcast stack: NDI audio/input, SDI, RTMP, output recording, camera input | Severe | Per-frame conversion, encoding and bandwidth while presenting |
| 2 | Live captions/translation on the booth | Medium to high if a local speech model runs on the booth; low if a cloud API is used | Keep it off the presenter process; run on the server or a separate worker |
| 3 | Different content per output, several video outputs, 4K | High | Each output has its own renderer and decoders |
| 4 | Heavy compositing (blur, masks, keying, edge blend, warp) | High | Per-frame GPU work |
| 5 | Dual-language layouts, more timers, reflow | Low | Layout and text work only |
| 6 | Importers, email, SSO, i18n, MCP server | Negligible at runtime | Cost is at import or request time |

## Appendix B: sources (read 3 December 2026)

Vendor pages:
- ProPresenter: [release notes](https://renewedvision.com/propresenter/release-notes), [all features and pricing](https://renewedvision.com/propresenter/all-features)
- EasyWorship: [release notes](https://downloads.easyworship.com/software/release-notes)
- Proclaim: [features](https://proclaim.logos.com/features), [sermon transcription](https://proclaim.logos.com/features/sermon-transcription), [live stream](https://proclaim.logos.com/features/live-stream), [interface languages](https://support.proclaim.logos.com/hc/en-us/articles/19864610222733-How-Do-I-Use-Proclaim-In-Another-Language)
- MediaShout: [what MediaShout can do](https://mediashout.com/docs/mediashout-7-user-guide/getting-started/what-mediashout-can-do)
- WorshipTools: [Presenter](https://worshiptools.com/presenter), [vs ProPresenter](https://www.worshiptools.com/compare/propresenter), [vs EasyWorship](https://worshiptools.com/compare/easyworship) (vendor comparisons, unverified)
- FreeShow: [GitHub releases](https://github.com/ChurchApps/FreeShow/releases)
- Quelea: [GitHub releases](https://github.com/quelea-projection/Quelea/releases)
- Holyrics: [home](https://holyrics.com.br)
- Planning Center: [changelog](https://www.planningcenter.com/changelog), [Church Center](https://www.planningcenter.com/church-center), [Church Center vs custom apps](https://www.planningcenter.com/compare-church-center-vs-custom-church-apps)
- Resi: [ProPresenter Stream](https://resi.io/blog/new-product-announcement-propresenter-stream/), [churches](https://resi.io/solutions/churches)
- Wordly: [church translation](https://wordly.ai/church-translation)
- OBS: [Bible verse overlay dock](https://obsproject.com/forum/resources/bible-verse-overlay-dock-for-church-livestreams.2431)

Third-party listings (weaker evidence):
- OpenLP: [Wikipedia](https://en.wikipedia.org/wiki/OpenLP) (3.1.7, 16 Feb 2026; the 2 December snapshot gave 2025 in error)
- VideoPsalm: [Capterra](https://www.capterra.com/p/170174/VideoPsalm/), [AlternativeTo](https://alternativeto.net/software/videopsalm/about)
- spf.io: [faith.tools listing](https://faith.tools/app/spf-io)
- SongShow Plus: [Capterra](https://www.capterra.com/p/140322/SongShow-Plus/) (listing only; features not verified)

Not researched separately: "Lyrics Presenter", "Church Presenter", "ChurchApp" and "Beyond/Cult". The free and freemium segment is covered by WorshipTools Presenter (formerly Worship Extreme), Holyrics, VideoPsalm, Quelea, FreeShow and OpenLP.
