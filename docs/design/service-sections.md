# Service sections: Pre-Service, Countdown, Service, Post-Service

Status: design only, not built yet (2026-11-29).

## What exists today

- `service_items.section` is a TEXT column added in schema v3 (`DEFAULT 'service'`, no CHECK constraint). `ServiceSection` in shared is `'pre' | 'warmup' | 'service' | 'post'`. Items are grouped by section in the editor, the share page and the presenter.
- The `service_items.type` CHECK constraint only covers item types (song, scripture, media, slides, note), so sections need no table rebuild.
- Presenter (`Control.tsx`) already has a live `flowPhase` (`pre | warmup | service | post`):
  - Pre/warmup and post slides loop (`loopIndexes`, `advanceLoop`).
  - At `serviceDate + serviceTime` it jumps to the first `service` slide ("Service started").
  - Spotify plays while the phase is pre, warmup or post, and pauses otherwise. It does an instant play or pause of the service's one playlist, with no fade.
- Services have `service_time`, `spotify_playlist_id` and `spotify_playlist_name` columns. There is no per-service JSON settings column.
- Spotify (`routes/spotify.ts`) uses an OAuth refresh token kept server-side:
  - Scopes include `user-modify-playback-state` and `user-read-playback-state`.
  - There is one chosen device (`spotifyDeviceId` setting), and `/api/spotify/play` and `/api/spotify/pause` endpoints. Play transfers to the device when needed and sets repeat to context.

## Data model

The four sections map onto the existing values, so existing items keep working:

| Section | `section` value | Notes |
|---|---|---|
| Pre-Service | `pre` | content loops |
| Countdown | `warmup` | renamed in the UI only, so no data rewrite is needed |
| Service | `service` | the normal order |
| Post-Service | `post` | loops; can be duplicated from Pre-Service |

Per-service section settings need one new JSON column. This is the only migration, and it is additive.

```sql
-- schema version N+1
ALTER TABLE services ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
```

`services.meta.sections` (validated in shared, same pattern as item meta):

```ts
interface ServiceSectionsConfig {
  pre:       { enabled: boolean; loop: { advanceSeconds: number; shuffle: boolean }; spotify?: SectionSpotify };
  countdown: { enabled: boolean; startsAt: 'HH:MM' | null;    // default: serviceTime minus the video length
               mediaId: string | null;                         // countdown video (library or built-in)
               endsAt: 'service-time' };                       // the countdown video ends exactly at serviceTime
  service:   { enabled: true };
  post:      { enabled: boolean; loop: {...}; spotify?: SectionSpotify; sameAsPre: boolean };
}
interface SectionSpotify { playlistId: string; playlistName: string; fadeInMs: number; fadeOutMs: number; volume: number /* 0-100 target */ }
```

- "Duplicate from Pre-Service" copies the `pre` items into `post` as new items (a normal item copy). `sameAsPre: true` lets Post reuse Pre's items live, without copying.
- The existing `spotify_playlist_*` columns are read as the fallback for `pre.spotify` so old services keep their playlist. New saves write `meta`.
- `SnapshotPayload.service` carries `meta`, so the presenter has it offline.

## Editor UI

- The plan column gets four section headers (Pre-Service, Countdown, Service, Post-Service). Each has an on/off switch and a small settings button.
  - Disabled sections collapse to their header, and their items are kept but greyed out.
  - Pre/Post settings: seconds per slide, shuffle, and Spotify (playlist picker from `/api/spotify/playlists`, fade-in/out seconds with a default of 4 s, target volume).
  - Countdown settings: the countdown video (media picker with library and built-ins), the start time (auto: service time minus the video length), and a preview of "starts 10:26:30, ends 10:30:00".
- Post-Service header menu: "Copy Pre-Service items" and "Use the same items as Pre-Service".
- Drag and drop between sections sets `section`, as today.

## Presenter behavior

- Going live starts at the first enabled section.
- **Pre-Service:** auto-advancing loop of its slides, using each slide's `autoAdvanceSeconds` or the section default. Video slides advance when the video ends. Its Spotify playlist fades in.
- **Countdown trigger:**
  - A timer checks once a second against the booth clock.
  - At `startsAt` it moves from Pre to Countdown, cross-fading with the normal transition, and plays the countdown video once with no loop.
  - If the operator went live after `startsAt`, it seeks the video to the matching offset, so it still ends at service time. If more than the video length has passed, it skips straight to Service.
  - When the video ends (or at `serviceTime`, whichever is first) it moves to the first Service slide. This reuses today's "Service started" path.
  - Pre-Service Spotify fades out over the countdown's first seconds.
- **Service:** manual, as today.
- **Post-Service:** the operator presses "End service", or the last Service slide advances. Post then loops like Pre, and its Spotify fades in.
- **Manual overrides:** section buttons in the control window (Pre, Countdown, Service, Post) jump at any time. A jump cancels pending timers and runs the fades. The loop pauses while the operator manually picks a slide inside the section and resumes on "Resume loop".
- **Disabled sections are skipped:**
  - With Countdown disabled, the service-time jump works as it does today.
  - With Pre disabled, going live starts on Countdown or Service.

## Spotify fades

- **How:** the Web API has no fade endpoint, so the server steps the volume with `PUT /me/player/volume?volume_percent=N&device_id=…`.
  - Use about 8 steps per second, at most about 20 steps per fade, to stay well under rate limits.
  - Start at 0, call play, then step up to the target. To fade out, step down to 0, pause, and restore the previous volume so the next manual play isn't silent.
- **Where:** new server endpoints `POST /api/spotify/fade-in { serviceId, section }` and `POST /api/spotify/fade-out`.
  - The server runs the fade so the refresh token never leaves it.
  - It keeps one in-flight fade per org; a new fade cancels the old one at its current volume.
  - The presenter calls them on section changes, in place of today's play and pause calls.
- **Requirements:**
  - Spotify Premium, since Web API playback control returns 403 PREMIUM_REQUIRED otherwise.
  - An available device, ideally the booth PC's Spotify app or a Connect speaker chosen in Settings. If the device is asleep, the existing transfer-then-play fallback is used.
  - The device must allow remote volume. Some (phones, some speakers) answer 403 VOLUME_CONTROL_DISALLOW; in that case play or pause instantly and tell the operator once.
- **Failure handling:**
  - Every Spotify call is best-effort and never blocks the slide flow.
  - The presenter shows a small toast with the reason: not Premium, no active device, volume not allowed, or offline.
  - If a fade-out fails partway, the server still sends pause.
  - With the booth offline, Spotify is skipped and the slides still run.
  - A 429 rate limit backs off using Retry-After and finishes the fade more coarsely.

## Migration and backup steps

1. Back up `data/anthem.db` (copy to `.backup/<date>/anthem.db`) before the first start of the new version. The server can also do this automatically before running a migration, the way the existing backup route writes a zip.
2. The migration is `ALTER TABLE services ADD COLUMN meta ...` with a `user_version` bump. It is additive and idempotent, and older builds ignore the column.
3. Migrate existing services lazily on read:
   - `meta.sections` is missing: derive it. Pre is enabled if the service has `pre` items. Countdown is enabled if it has `warmup` items, with no video until one is chosen. Post is enabled if it has `post` items.
   - The Pre Spotify settings come from `spotify_playlist_*`.
4. Presenter caches made before the upgrade have no `meta`. The presenter treats that the same way, so cached services still run offline.
