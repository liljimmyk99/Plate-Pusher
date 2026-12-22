# Backups

Policy: root `AGENTS.md` §10 ("Backups are light"). The API takes a nightly snapshot of its SQLite database into a backup folder and keeps the newest 14. Admins can also take one at any time with **Back up now** in Settings → Backups. There is no encryption and no cloud copy; copying snapshots off the Mac mini is up to you (below).

## What the API does

- **When:** every day at **03:00 UTC**, inside the API process. On start, it also takes one at once if the newest snapshot is missing or over a day old, so a server that was down at 03:00 catches up.
- **How:** `VACUUM INTO`, which writes a compact, consistent copy of the whole database while the app keeps running (WAL mode). The copy is written as `.tmp-…` and renamed when complete, so a half-written file is never kept; a failed run removes its temporary file and leaves the older snapshots alone.
- **Where:** the folder in `BACKUP_DIR` (inside the container, `/backups`). Each file is `plate-pusher-<UTC time>.db`, e.g. `plate-pusher-20261203T030000Z.db`, and is a complete SQLite database. A manual snapshot (Back up now) is `plate-pusher-<UTC time>-manual.db`.
- **Rotation:** after each snapshot, all but the newest **14** `plate-pusher-*.db` files are deleted, nightly and manual counted together. Other files in the folder are left alone.
- **Status:** Admin → Status shows the newest snapshot's time and size, "None yet" before the first, or "Off" when `BACKUP_DIR` isn't set (then the API logs a warning at start and takes none).
- **Logs:** `backup done` with the kind (nightly or manual) and size, `backup failed` with the kind and error type, or `backup skipped` when the nightly run finds another one going. Never a path or any contents.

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

`BACKUP_HOST_DIR` is on the encrypted `/srv` volume on the Mac mini, next to the database (`docs/shared-host.md`).

### Showing where a snapshot is, and the copy line

Three settings in the host's `.env` let Settings → Backups say where a finished snapshot sits and how to copy it:

| Setting | What it does | Without it |
|---|---|---|
| `BACKUP_HOST_DIR` | Already the bind source for `/backups`. Compose also passes it to the API, so it can show the file's path on the Mac mini. | Settings shows the container path (`/backups/…`) and says it is the path inside the container. |
| `BACKUP_SSH_HOST` | The SSH name of the Mac mini as your computer knows it, e.g. `macmini`. Used to build the `scp` line. | No `scp` line is shown. |
| `BACKUP_GROUP_GID` | The id of a group allowed to read snapshots (below). The folder becomes `0750` and each file `0640`, owned by that group. | Folder `0700`, files `0600`, readable only by uid 65532 (and root). |

```bash
BACKUP_HOST_DIR=/srv/plate-pusher/backups
BACKUP_SSH_HOST=macmini
BACKUP_GROUP_GID=<gid from below>
```

### Letting your SSH user read snapshots (optional)

So the `scp` line works without `sudo`, give read access to a dedicated group that holds only your own SSH user. On the Mac mini:

```bash
# 1. A group just for reading backups, with your SSH user in it.
sudo groupadd --system platebackup
sudo usermod -aG platebackup <your-ssh-user>

# 2. The folder: still owned by the API's user, group platebackup, mode 2750.
#    The setgid bit (the 2) makes new files keep the platebackup group.
sudo chgrp platebackup /srv/plate-pusher/backups
sudo chmod 2750 /srv/plate-pusher/backups

# 3. Snapshots already in the folder.
sudo chgrp platebackup /srv/plate-pusher/backups/*.db
sudo chmod 640 /srv/plate-pusher/backups/*.db

# 4. The group's id, for BACKUP_GROUP_GID in .env.
getent group platebackup | cut -d: -f3
```

Then set `BACKUP_GROUP_GID` in `.env` and `docker compose up -d`. Compose adds the group to the API container (`group_add`), and the API sets each new snapshot's group and mode itself. Sign out of SSH and back in so your user picks up the new group.

Your user must also be able to pass through the folders above it. Check with `namei -l /srv/plate-pusher/backups`; if one stops it, give the group search (`x`) on that folder, never read.

Without `BACKUP_GROUP_GID` the folder stays `0700` and files `0600`, and only root can copy them. Then copy them as root in a host task (the `rsync` in root's crontab below). Piping a file out with `ssh macmini sudo cat … > file.db` is not recommended.

## Back up now

Take one before an upgrade, or whenever you want a copy you can take with you.

- **In the app:** Settings → Backups → **Back up now**. Admins only.
- **From the command line:**

  ```bash
  docker compose exec api /api backup now
  ```

  It prints the file it wrote and its size.

Only one backup runs at a time. Back up now while one is running (manual or nightly) is refused with "A backup is already running", and the nightly run skips if a manual one is still going. When `BACKUP_DIR` isn't set, Back up now is off.

A run has three steps, shown live in Settings:

1. **Snapshot:** `VACUUM INTO` a `.tmp-…` file. Progress is the temporary file's size against the database's size (`page_count × page_size`, read before it starts).
2. **Save:** fsync the file, rename it to its final name (`plate-pusher-<UTC time>-manual.db` for Back up now), and set its mode and group.
3. **Prune:** keep the 14 newest snapshots, nightly and manual together.

When it is done, Settings shows the file's path on the Mac mini and, with `BACKUP_SSH_HOST` set, a line to copy it:

```bash
scp macmini:/srv/plate-pusher/backups/plate-pusher-20261214T101500Z-manual.db .
```

A failed run shows a short reason only, never a path, and leaves the older snapshots alone.

## Copying snapshots to your computer

Run the `scp` line from Settings → Backups on your computer. It needs your SSH user in the backup group (above). A copied file is a complete SQLite database; to put it back, copy it to the Mac mini and give its path to `scripts/restore.sh` (below).

## Copying the folder off the Mac mini

The snapshots only protect against mistakes and a corrupt database while they sit on the same disk. Copy the folder somewhere else regularly; this is a host task, outside the app. For example, from another machine on the tailnet, nightly after 03:00 UTC (as a user in the backup group, or as root):

```bash
rsync -a --delete <user>@<mac-mini-host>:/srv/plate-pusher/backups/ ~/plate-pusher-backups/
```

or from the Mac mini to a mounted external disk, in the host's crontab:

```cron
30 4 * * * rsync -a /srv/plate-pusher/backups/ /mnt/<backup-disk>/plate-pusher/
```

`--delete` mirrors the rotation; leave it out to keep older snapshots on the other side.

## Restoring a snapshot

A restore puts the whole database back as it was at the snapshot's time, for every user. Anything logged after it is lost, so take a snapshot of the current state first if it might still be wanted.

### With the script

From the checkout on the server (`/opt/stacks/plate-pusher` on the Mac mini today, `/srv/plate-pusher` in `docs/deploy.md`'s steps):

```bash
scripts/restore.sh --list
scripts/restore.sh plate-pusher-20261203T030000Z.db
```

The argument is a snapshot's name in the backup folder, or the path of a snapshot file on the host (for one copied back from elsewhere). Manual snapshots (`…-manual.db`) are listed and restored the same way. The script:

1. Checks the file is a SQLite database.
2. Stops the API (`docker compose stop api`). The web container keeps serving and shows sign-in errors for a moment.
3. Moves the current database (and any `-wal`/`-shm` file) aside as `plate-pusher.db.pre-restore-<UTC time>`, then copies the snapshot in. This runs in a throwaway container as the API's user with the API's own volumes.
4. Starts the API and waits for its health check. Migrations run first, so an older snapshot is brought up to the current schema.

`--yes` skips the confirmation; `--project-dir` restores another Compose project (the e2e stack is `e2e/`).

To undo a restore, run the same steps by hand with the `.pre-restore-…` file. Delete old `.pre-restore-…` files once the restore is confirmed; they sit beside the database, in `/srv/plate-pusher/data` on the Mac mini today or in the `api-data` volume without `docker-compose.prod.yml`.

### By hand

```bash
docker compose stop api
docker run --rm --user 65532:65532 --network none \
  --volumes-from "$(docker compose ps -aq api)" node:26-alpine sh -euc '
    cd /data
    for f in plate-pusher.db plate-pusher.db-wal plate-pusher.db-shm; do
      if [ -e "$f" ]; then mv "$f" "$f.pre-restore"; fi
    done
    cp /backups/<snapshot>.db plate-pusher.db'
docker compose up -d --wait api
```

### Check it

1. `docker compose ps`: `api` is healthy.
2. Sign in, which proves the users and password hashes came back. Every session made after the snapshot is gone, so each device signs in again.
3. History shows the newest workout from before the snapshot, and nothing after it.
4. Admin → Status shows the database size.

### Restore log

A restore on the real host is part of the M5 gate (issue #66). Record each one here.

| Date | Host | Snapshot | Checked | By |
|---|---|---|---|---|
| 2026-12-03 | local e2e stack (not the real host) | the e2e stack's own `backup now` | `scripts/restore.sh` from the backup folder and from a host file: a user added after the snapshot is gone, one from before signs in; a non-SQLite file is refused before the API stops | Claude |
