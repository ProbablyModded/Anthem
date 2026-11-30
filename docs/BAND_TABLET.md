# Band tablets and live sync

Musicians on the platform sign in to a tablet at **`/band`** on the Anthem server (any tablet browser; add it to the home screen for a full-screen app). Everything they change saves at once and reaches the server, the presenter and the other tablets in realtime. There is no Publish step.

## Who can do what

- A new role, **Musician** (Team → add a team member). Musicians only see `/band` (and `/stage`); the planning pages redirect them there.
- Musicians, editors and admins can, from the tablet:
  - reorder the setlist (drag the grip in **Reorder** mode),
  - change a song's arrangement for the service (the same ProPresenter-style chip editor as the Service Editor and presenter; the slides are re-ordered on the server),
  - set the key the band plays a song in for the service (shared by every tablet),
  - edit and replace a song's chord chart (text), and replace or add a chord sheet PDF in a key,
  - ask for another key from SongSelect.
- Viewers can open `/band` read-only.

## What the tablet shows

- **Chart**: the chord chart in the band's key, in the order the service plays the song (Verse 1, Chorus, Verse 2, Chorus…). It uses the text chord chart saved from SongSelect next to the PDF (`song.source.chordCharts`) when there is one, transposed if needed; otherwise the song's own section chords; otherwise the lyrics. Text size is adjustable per tablet.
- **PDF**: the stored chord and lead sheets, drawn with pdf.js so they show on iPad and Android alike, and cached in the browser so a sheet opened once still shows offline.
- **Arrangement**: the drag-and-drop arrangement editor.
- **Follow live**: jumps to the song the presenter is showing (from the existing `/api/live` feed).
- The last copy of each service is kept on the tablet, so it still shows if the network drops.

## Getting more keys

- The Chart tab plays in any key straight away (chords are transposed on the tablet).
- An official SongSelect PDF in another key needs the presenter, which holds the CCLI sign-in. **Get {key} from SongSelect** on the tablet files a request; the presenter shows a banner ("The band asked for … in …") with **Get {key}**, which opens SongSelect on that song's "Get another key…". When the PDF arrives, the request clears and the tablets show it.

## Live sync (no Publish)

- `GET /api/events` is a server-wide change feed (server-sent events): `service`, `service-order`, `published`, `song`, `songs`, `services`, `key-requests`. Events carry ids only; clients refetch what they show.
- Every successful change to a service or song (from any client, through the server's `onResponse` hook) emits an event and, with **Settings → Live sync** on (default), publishes the service automatically 1.5 s later. Song edits republish every service that uses the song. Automatic snapshots within 10 minutes are folded into the newest, so the version history doesn't fill up.
- Not published automatically: services that need a sign-off (Settings → Require sign-off), and services with media still transcoding (retried every 15 s).
- The presenter listens to the feed and downloads a published change at once (the 5-second poll stays as a fallback). While live it still holds the update until it goes off air, or until the operator presses **Apply now**, so slides never jump under the operator.
- The web Service Editor already receives item edits through presence; it now also follows setlist reorders made elsewhere.

## Conflicts

- Arrangement changes send the order the tablet started from. If someone else changed it meanwhile, nothing is saved, the tablet shows the newer order and says so. Other edits to the same item (slide design, notes) don't conflict with an arrangement change, since the server re-orders the current slides.
- Setlist reorders, keys, charts and PDFs are last-write-wins; every client sees the result within a second through the change feed, so a stale view doesn't last.

## API

| Method | Path | Who |
| --- | --- | --- |
| GET | `/api/events` | signed in |
| GET | `/api/band/services`, `/api/band/services/:id` | signed in |
| PUT | `/api/band/services/:id/items/:itemId/arrangement` | musician, editor, admin |
| PUT | `/api/band/services/:id/items/:itemId/key` | musician, editor, admin |
| PUT | `/api/services/:id/items/order` | musician, editor, admin |
| PUT | `/api/band/songs/:id/chart` | musician, editor, admin |
| POST | `/api/band/songs/:id/files` (PDF, multipart: resource, key, file) | musician, editor, admin |
| GET / POST / DELETE | `/api/band/key-requests` | signed in / band roles |

Uploading a PDF needs the song to come from SongSelect or to have a CCLI number, because song files are stored under `song-files/{CCLI}/`.
