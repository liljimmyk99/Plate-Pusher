# Backups

Policy: root `AGENTS.md` §10 ("Backups are light"). The API takes a nightly snapshot of its SQLite database into a backup folder and keeps the newest 14. There is no encryption, no cloud copy and no backup control in the admin panel; copying the folder off the Mac mini is a host task (below).

## What the API does

- **When:** every day at **03:00 UTC**, inside the API process. On start, it also takes one at once if the newest snapshot is missing or over a day old, so a server that was down at 03:00 catches up.
- **How:** `VACUUM INTO`, which writes a compact, consistent copy of the whole database while the app keeps running (WAL mode). The copy is written as `.tmp-…` and renamed when complete, so a half-written file is never kept; a failed run removes its temporary file and leaves the older snapshots alone.
- **Where:** the folder in `BACKUP_DIR` (inside the container, `/backups`). Each file is `plate-pusher-<UTC time>.db`, e.g. `plate-pusher-20261203T030000Z.db`, and is a complete SQLite database.
- **Rotation:** after each snapshot, all but the newest **14** `plate-pusher-*.db` files are deleted. Other files in the folder are left alone.
- **Status:** Admin → Status shows the newest snapshot's time and size, "None yet" before the first, or "Off" when `BACKUP_DIR` isn't set (then the API logs a warning at start and takes none).
- **Logs:** `backup done` with the size, or `backup failed` with the error type. Never a path's contents.

Each snapshot holds every user's data, including password hashes and session token hashes. Keep the folder and every copy of it private.

## Setting the folder

The root `docker-compose.yml` mounts `${BACKUP_HOST_DIR:-api-backups}` at `/backups` and sets `BACKUP_DIR=/backups`.

- **Default:** the `api-backups` Docker volume. Fine for trying the stack; harder to copy off the machine.
- **On the server:** a host folder, so it can be copied elsewhere. In the host's `.env`:

  ```bash
  BACKUP_HOST_DIR=/srv/plate-pusher/backups
  ```

  Create it first and give it to the API's user (uid 65532, the distroless `nonroot` user), since the container has no root to fix it:

  ```bash
  sudo mkdir -p /srv/plate-pusher/backups
  sudo chown 65532:65532 /srv/plate-pusher/backups
  sudo chmod 700 /srv/plate-pusher/backups
  ```

  Then `docker compose up -d` again. Admin → Status should say "None yet" until the first snapshot, which on a fresh start is taken at once.

## Taking one now

```bash
docker compose exec api /api backup now
```

It prints the file it wrote and its size, then prunes to the newest 14 like the nightly run. Take one before an upgrade.

## Copying the folder off the Mac mini

The snapshots only protect against mistakes and a corrupt database while they sit on the same disk. Copy the folder somewhere else regularly; this is a host task, outside the app. For example, from another machine on the tailnet, nightly after 03:00 UTC:

```bash
rsync -a --delete <user>@<mac-mini-host>:/srv/plate-pusher/backups/ ~/plate-pusher-backups/
```

or from the Mac mini to a mounted external disk, in the host's crontab:

```cron
30 4 * * * rsync -a /srv/plate-pusher/backups/ /mnt/<backup-disk>/plate-pusher/
```

`--delete` mirrors the rotation; leave it out to keep older snapshots on the other side.

## Restore

See "Restoring a snapshot" below (issue #66).
