# Running Dungeon Tablet on your own server

For step-by-step setup on a Linux home server or Proxmox container, see [home-server-linux.md](home-server-linux.md).
This page explains how your data is protected and how backups work.

## How your data is kept safe when power fails

Everything lives in one data folder (`backend/var/`, or wherever `CAMPAIGN_DATA_DIR` points):

| Path | What it holds |
|---|---|
| `campaign.db` (plus `campaign.db-wal`, `campaign.db-shm` while running) | All campaigns, characters, notes, encounters, scenes, accounts |
| `uploads/` | Map images, portraits, profile pictures, add-on images |
| `packs/` | Your private content packs, if you use them |

What the app does so a power cut or crash can't corrupt that data:

- **The database is SQLite in write-ahead-log mode with `synchronous=FULL`.** A change is on the disk before the
  app reports it saved. After a power cut, SQLite replays or discards the unfinished part of the log on the next
  start. You get every change that was saved, and the database is never left half-written.
- **Every change is one transaction.** For example, moving coins writes both balances and the `Transaction` record
  together, or none of them.
- **Uploaded files are written atomically.** The file goes to a temporary name, is flushed to disk, and is then
  renamed into place. A crash mid-upload leaves no half image; leftover temporary files are cleaned up at the next
  start.
- **Old files are deleted only after the database stops using them** (after the commit). A crash can leave a spare
  file behind, but never a database entry pointing at a missing image.
- **Uploads that stop halfway** (a phone losing signal mid-upload) are rejected whole. Map packs are checked
  completely before anything is saved.

What you need to do on your side:

1. **Keep the data folder on a local disk** (ext4, XFS, APFS or NTFS). Don't use a network share (NFS or SMB) or a
   synced folder (OneDrive, Dropbox, Google Drive): SQLite's locking and flushing aren't reliable there, and
   syncing a live database can corrupt it. Keep the code in a synced folder if you like, and point
   `CAMPAIGN_DATA_DIR` somewhere local, e.g. `CAMPAIGN_DATA_DIR=/srv/character-tablet`.
2. **Don't turn off the disk's write cache flushing** (no `nobarrier` mount options; leave Windows' "write-cache
   buffer flushing" on).
3. **Take backups** (below). Crash safety protects against power cuts, not against a failing disk or a mistaken
   delete.
4. **Optional:** a small UPS lets the server shut down cleanly. The data is safe without one.
5. **Run one server process** (the default `uvicorn` command). SQLite handles one writer at a time; the app waits up
   to 10 seconds for a busy database rather than failing.

## Backups

Campaign settings shows the live campaign and its two most recent automatic .tablet exports. The server
checks on startup and every minute. Creation or a saved campaign edit starts a one-hour idle period.
Reading a campaign or viewing a backup does not restart it. Unchanged campaigns get no repeat copies.
DMs can preview or download a version and import it as a separate campaign.

These versions live in the database and disappear when the campaign is deleted. They have the same limits
as campaign exports, including omitted encounters, private player notes and some logs. Keep independent
server backups for full recovery and disk failure protection. The commands below cover the whole server.

```bash
cd backend && uv run python -m app.backup /mnt/backup-disk/character-tablet --keep 14
```

This writes a dated folder holding a consistent copy of the database, made with SQLite's online backup, so the app
can keep running. It also copies `uploads/` and `packs/`. The copy is integrity-checked before the folder gets its
final name, so any backup folder you see is complete. `--keep 14` deletes the oldest copies beyond 14.

Run it nightly with cron (`crontab -e`):

```
17 3 * * * cd /path/to/character-tablet/backend && uv run python -m app.backup /mnt/backup-disk/character-tablet --keep 14
```

To check the live database at any time: `uv run python -m app.backup --check` (prints `ok`).

To restore, stop the server, copy `campaign.db` and `uploads/` from a backup folder into the data folder, then
start the server again. Delete any `campaign.db-wal` / `campaign.db-shm` left in the data folder first.

Each person can also download their own data from Account settings › Export my data.

## How much storage you need

Measured on this version with a heavily used test campaign:

| Content | Database size |
|---|---|
| Empty database (all tables) | ~0.2 MB |
| 6 characters with long notes, spells and features | ~0.1 MB |
| 300 NPCs with descriptions and secrets | ~0.6 MB |
| 100 locations with notes | ~0.2 MB |
| 100 finished encounters with 300 log lines each | ~2.2 MB |
| 2,000 coin and item transactions | ~0.2 MB |
| A tabletop scene with a fully revealed 60 × 40 grid | ~0.02 MB |
| **Total for a big campaign** | **~3.5 MB** |

Text barely matters; **images are what take space**. A map image is usually 0.5–5 MB, and the app accepts up to
25 MB per image. A portrait is typically 0.1–1 MB.

| | Disk |
|---|---|
| The app itself (Python environment ~100 MB, built front end ~2 MB, SRD data ~3.5 MB) | ~110 MB |
| One campaign: database plus ~20 maps and portraits | ~10–100 MB |
| Five active campaigns | ~0.1–0.5 GB |
| Backups: 14 nightly copies of the above | 14 × (database + uploads) |

**Recommendation:** 2 GB of free disk is plenty for a group, backups included; 10 GB covers several groups with
large map collections. Memory: the server uses about 100–150 MB of RAM. Any small computer works, including a
Raspberry Pi 4 or an old laptop.
