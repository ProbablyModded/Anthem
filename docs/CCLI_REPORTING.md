# CCLI usage reporting

Settings → **CCLI reporting** (administrators).

## What CCLI offers (checked December 2026)

- A church with a CCLI Church Copyright License reports each song it reproduced by CCLI song number, with a count per copy type: **Print, Digital, Record, Translate**; a Streaming License adds **Stream**.
- **Automatic reporting is partner-only.** The church links its CCLI/SongSelect account inside a participating product (ProPresenter, Planning Center, Proclaim, ChurchTools, WorshipTools…) and that product reports for it. CCLI publishes no public reporting API and no file-upload format, and its partner program is not taking new partners (see `CCLI_PARTNERSHIP.md`).
- Everyone else enters songs by hand at <https://reporting.ccli.com>. Anthem does not scrape or automate that site.

## What Anthem does

1. **Counts what was actually shown.** The presenter records a song the first time its slides are on the audience screens (live, not black or cleared). It keeps a queue on the booth computer, so an offline service is sent when the presenter is back online. The live relay records it too. Songs that were only planned are listed but not counted, unless the church turns on "count planned songs" for services run without Anthem's presenter.
2. **Prepares one report per service**, `delayDays` (default 7) after its date. Until it is reported it is rebuilt on every refresh, so a CCLI number added to a song later is picked up. Each song counts once per service, with one copy of each chosen type (Digital by default). Public-domain songs and songs without a CCLI number are listed with the reason.
3. **Admin review.** Change counts (e.g. 150 printed bulletins), leave a song out, then either *I entered this at CCLI: mark reported* (manual adapter) or *Send to CCLI* (API adapter, when available). Reports can be skipped or reopened. Admins get a notification when reports are ready. A CSV (one row per song, a column per copy type) covers any date range.
4. **CCLI metadata on songs.** SongSelect imports (the presenter's SongSelect panel, `.usr`, lyrics `.txt`, ChordPro, ProPresenter) store CCLI's details on the song: number, title, artist, writers, copyright holders, administrators, year, themes, public-domain flag. Re-importing fills gaps and never overwrites. A SongSelect footer's "CCLI License #" fills in the church's license number when it is empty.

## Dropping in CCLI's API

`apps/server/src/ccli-adapters.ts` defines `CcliReportingAdapter` (`status(config)`, `submit(submission, config)`). The `ccli-api` adapter is a placeholder that reports itself unavailable. Once CCLI grants partner access and documentation, implement a client with the same interface (church OAuth link, tokens stored server-side, partner subscription key from the environment, never in the repository) and call `registerCcliAdapter()` at startup. Scheduling, review, auto-send and status tracking already work with it.

## API

| Method | Path | |
|---|---|---|
| GET/PUT | `/api/ccli/config` | license numbers, copy types, delay, adapter, auto-send |
| POST | `/api/ccli/shown` | presenter queue: `{ events: [{ serviceId, songId, shownAt }] }` |
| GET | `/api/ccli/reports` | refreshes, then lists reports |
| PUT | `/api/ccli/reports/:id` | `{ edits: { excludedSongIds, counts } }` |
| POST | `/api/ccli/reports/:id/submit` · `/skip` · `/reopen` | |
| GET | `/api/ccli/reports.csv?from&to&status=all` | |

The older `/api/reports/ccli` (planned songs at publish time) still works.
