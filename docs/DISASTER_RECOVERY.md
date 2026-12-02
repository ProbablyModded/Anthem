# Backups and disaster recovery

Everything Anthem knows lives in one folder on the server, `DATA_DIR`:

| Install | Data folder |
|---|---|
| Windows server app | `C:\ProgramData\Anthem` (tray menu → Open data folder) |
| Docker | the `anthem-data` volume, mounted at `/data` |
| Development (`npm run dev`) | `./data` in the repository, or `DATA_DIR` from `.env` |

It holds `anthem.db` (the SQLite database: accounts, songs, services, published snapshots, settings), `media/` (uploads and transcoded videos), `fonts/`, and `song-files/` (SongSelect PDFs and chord charts).

The booth presenter also keeps its own offline copy of every downloaded service and its media, so **a dead server does not stop Sunday**: open the service from the presenter's **Downloaded** tab.

## Taking a backup

- **From the web app:** Settings → Self-hosting → **Download complete backup**. You get `anthem-backup-YYYY-MM-DD.zip` with a consistent copy of the database (taken with SQLite `VACUUM INTO`, safe while the server runs) and the `media/`, `fonts/` and `song-files/` folders.
- **Cold copy:** stop the server (tray → Stop server, or `docker compose stop`), copy the whole data folder, start it again.

Keep at least one copy off the server PC (a USB drive or another computer), and take one before any upgrade.

## Restoring

1. Install Anthem on the replacement machine (or keep the existing install) and start it. On a brand-new install, create any administrator on the setup page; it is replaced by the restore.
2. Settings → Self-hosting → **Restore from backup**, and choose the backup zip. Anthem checks the archive (safe paths, a readable Anthem database that passes SQLite's integrity check) and stages it. Nothing changes yet.
3. Restart the server. On start it swaps the staged database, media, fonts and SongSelect files in (backups made before 2026-12-02 have only the database and media; the other folders are then left as they are), and moves the previous data to `restore-backup-<timestamp>` in the data folder (delete it once you're happy).
4. Sign in with an account **from the backup**. Accounts created on the new install before the restore are gone.
5. In the presenter, sign in again if asked, and re-download the next service so its cache matches.

If the swap fails, the server puts the previous data back and logs the error (`server.log` in the data folder's `logs/` on Windows).

From a cold copy instead: stop the server, replace the data folder with the copy, start the server.

## The drill

`npm test` runs `apps/server/src/restore-drill.test.ts`, which does the whole cycle with real servers: it creates a song with chords, uploads an image, publishes a service, downloads the backup, restores it onto a fresh server with a different administrator, restarts it, and checks that the original accounts work, the song and its chords are back, the image is byte-for-byte identical, and the published snapshot is unchanged. It also checks that a backup taken before any media upload restores.

Worth doing by hand once a year, on a spare computer: take a backup from the real server, restore it as above, open next Sunday's service in a presenter pointed at the spare, and present a few slides.

## What can go wrong on a Sunday, and what to do

| Problem | What still works | What to do |
|---|---|---|
| Server PC dead or network down | The presenter runs every downloaded service offline, with its media. The presenter's own LAN stage and remote keep working. | Present from the **Downloaded** tab. Fix the server after the service. |
| A service wasn't downloaded before the outage | Nothing for that service. | Restore the latest backup on another computer, point the presenter at it, and download. |
| Database damaged | | Stop the server, restore the latest backup (or cold copy). |
| Presenter PC dead | The server and the web app. | Install the presenter on another computer, sign in, download the service. |
