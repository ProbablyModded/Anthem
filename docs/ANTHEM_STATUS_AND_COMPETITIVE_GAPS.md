# Anthem status and competitive gaps

**Snapshot date:** November 21, 2026  
**Scope:** Current project notes and source status, plus a product-level comparison of Anthem with Proclaim, ProPresenter, EasyWorship, and open-source options.

This is a return point for the Anthem handoff. It records what the project says is implemented, what still needs proof or external dependencies, and the product gaps that should guide future work. It is not a claim that every feature has passed a real Sunday-service test.

## Current project status

Anthem is a broad self-hosted worship planning and presentation suite. The repository includes the TypeScript server, React web editor, Electron presenter, and Android TV signage client.

### Implemented in source or documented as built

- Service planning, templates, recurring services, item and slide notes, and live service publishing.
- Song library, labeled sections, plain-text lyric editing, saved arrangements, arrangement editing, chord charts, transposition, and ProPresenter song import.
- Scripture lookup and search, Bible import, scripture slide splitting, theme and background controls.
- Media library, presentation canvas, slide import, themes, backgrounds, and CCLI copyright reporting.
- Presenter flow and single-item views, slide and lyric browsing, audience and stage outputs, live controls, preview, display profiles, test patterns, and output recovery logic.
- Web and tablet stage/remote views, notes and chords, audience links, live polls, quick screens, and operator messages.
- Signage management and an Android TV player.
- Server backup/restore UI, diagnostics, audit activity, and authentication features.
- Local media and service sync features, plus partial offline editing and caching.

The open song defects from the handoff were addressed in source: the plain-text view uses the song's canonical labeled sections rather than repeating sections to reproduce an arrangement, and legacy service items can hydrate missing song-component metadata from the linked library song.

### Checks completed

- Shared/server test suite: 29 passed, 0 failed.
- Server, web, shared, and renderer TypeScript checks passed.
- Presenter TypeScript check passed.
- Presenter and web editor build passed.

### Still open or not verified

- **Real hardware:** projector output, second-monitor preview, display hot-plug/recovery, video audio, black/clear actions, recording upload, and booth-PC behavior have not been verified on the church setup.
- **Android TV:** build and network-loss/boot behavior remain unverified. The current development environment does not have the Android SDK or Gradle wrapper.
- **Automated coverage:** presenter main-process tests and integration/end-to-end coverage are still open.
- **Deployment:** Docker build/run was not verified because the Docker Desktop engine was unavailable. The current presenter installer predates recent source changes; the new package attempt could not complete because GitHub DNS was unavailable. Signing and update/rollback also remain open.
- **Recovery operations:** complete a restore drill and document disaster recovery.
- **External or native integrations:** SongSelect/CCLI API access needs credentials; API.Bible needs a key and licensed formats; NDI/SDI needs SDK/hardware; full-fidelity PowerPoint/Keynote import and alpha-video backgrounds need further native media work.
- **Local server links:** links from temporary tool sessions are not a dependable way to reach Nick's local server. Run the app from a local PowerShell session on the PC and keep that process open when using localhost.

See [`PLAN.md`](../PLAN.md) and [`FEATURE_GAPS.md`](../FEATURE_GAPS.md) for the project checklists, and [`FEATURE_COMPARISON.md`](FEATURE_COMPARISON.md) for the feature inventory and competitor comparison.

## Competitive gaps by priority

> **Superseded (2 December 2026):** the competitor comparison below is kept for history. The current, code-based inventory and ranked gaps are in [FEATURE_COMPARISON.md](FEATURE_COMPARISON.md).

These categories describe product priorities, not a feature-by-feature scorecard. Competitor features below are summarized from their current official product pages and documentation linked at the end.

### Essential features for functioning

| Capability | Anthem position | Work needed |
|---|---|---|
| Dependable audience output and transitions | Implemented in source; hardware pass still open | Validate live output, monitor changes, video playback/audio, transitions, and recovery on the booth PC and projectors. |
| Clear operator flow | Flow and single-item modes plus slide/lyrics browsing exist | Simplify live-service navigation and prove a volunteer can locate the next item or lyric without losing the live state. |
| Stage/confidence display and remote control | Implemented in the presenter and web/tablet views | Verify synchronization, reconnect, QR pairing, and service-state recovery during real network interruptions. |
| Service, song, scripture, and media preparation | Broad local workflows are built | Test end-to-end with real service plans, licensed data, and imported presentations. SongSelect and API.Bible access remain dependent on credentials. |
| Backup, restore, install, and recovery | Backup/restore and diagnostics are documented as built | Run a restore drill, validate a Docker deployment, rebuild the installer, and finish update/rollback procedures. |
| Signage reliability | Manager and Android TV client are present | Build on an Android SDK-equipped machine and verify offline behavior, reconnect, and start-on-boot. |

### Stand-out features

| Product | Notable strength | Anthem opportunity/gap |
|---|---|---|
| **Proclaim** | Connected team preparation: browser/mobile editing that syncs to the booth, unlimited collaborator seats, Planning Center import, Logos integration, built-in media, and signage. | Anthem has web/mobile editing and server sync in its project notes, but needs a similarly cohesive collaboration and church-planning experience. Make it easy for worship leaders, pastors, and booth operators to stay aligned. |
| **ProPresenter** | Production control: flexible multi-screen output, stage layouts, live edits, API, MIDI/DMX, NDI, and MultiTracks integration. | Anthem has broad output controls and stage tools, but NDI/SDI and external song integrations remain open or blocked. Its existing output features still need hardware proof. |
| **EasyWorship** | Volunteer-oriented live workflow, contiguous schedule, web display, real-time messages, MIDI cues, and NDI/broadcast output. | Anthem should make the live screen feel obvious under pressure, with a prominent next action, a clear audience preview, and quick access to slide or lyric selection. |
| **FreeShow** | Free/open-source presenter with stage display, remote control, and media. | Anthem can differentiate with its integrated service planning, media/signage administration, and broader operational workflow while keeping setup approachable. |
| **OpenLP** | Free/open-source workflow with service management, Bible/song support, browser remote, and stage view. | Anthem can offer a more polished all-in-one workflow and richer output design, while matching the accessibility and platform flexibility expected from an open-source alternative. |

### Desirable features

- Planning Center service import and a smooth planning-to-presentation handoff.
- Licensed SongSelect/CCLI lyrics and chord imports, and API.Bible translation access where permitted.
- NDI/SDI output and deeper integration with broadcast, lighting, MIDI, and playback systems.
- Higher-fidelity PowerPoint/Keynote import and native alpha-video backgrounds.
- Polished multi-user collaboration, permission controls, comments, and change visibility across editor and presenter.
- Signed installers, dependable updates with rollback, clear diagnostics, and tested disaster recovery.
- Production-ready Android TV signage with offline caching and resilient reconnect behavior.

## Presenter design baseline

The original presenter in `apps/presenter` remains the active version. Its intended navigation includes both **Flow** and **Single item** modes, with **Slides** and **Lyrics** views available in either mode. The abandoned redesign prototype has been removed; no remake UI was merged into the presenter.

## Official comparison sources

- [Proclaim product page](https://proclaim.logos.com/) and [Planning Center integration](https://www.planningcenter.com/integrations/faithlife-proclaim)
- [ProPresenter feature overview](https://renewedvision.com/propresenter/all-features) and [ProPresenter product page](https://renewedvision.com/propresenter)
- [EasyWorship features](https://easyworship.com/software/features) and [output overview](https://support.easyworship.com/support/solutions/articles/24000028110-how-many-outputs-can-easyworship-handle-)
- [FreeShow project](https://github.com/ChurchApps/FreeShow)
- [OpenLP project](https://openlp.org/) and [OpenLP manual](https://manual.openlp.org/)
