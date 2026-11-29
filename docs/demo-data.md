# Running the app locally with demo data

`scripts/web.sh` starts the whole app on your machine and signs you into a ready-made demo account full of sample data. Everything is made up, and it stays on your machine.

## What you need

- Go (version in `backend/go.mod`), Node 24 (23.6 or later works), `curl`
- For `--docker`: Docker Desktop, running

The script installs `web/` and `e2e/` dependencies the first time (the seed reuses the end-to-end suite's API helpers).

## Quick start

```bash
scripts/web.sh
```

It builds the API, starts it on port 8080 with its own database (`.local/demo.db`), creates the demo admin, fills it with sample data and starts Vite. Open **http://localhost:5173** and sign in:

| | |
|---|---|
| Username | `demo` |
| Password | `demo-password-123` |

These are made-up credentials for local stacks only; never reuse them on a real server. To use others, set `DEMO_USERNAME` and `DEMO_PASSWORD` (at least 12 characters) on a fresh database. Ctrl-C stops Vite and the API.

### Options

| Command | What it does |
|---|---|
| `scripts/web.sh` | Native: Go API on :8080 and Vite on :5173 with hot reload |
| `scripts/web.sh --docker` | The `e2e/` Docker stack (the production images behind Caddy) on **https://localhost:18443**, seeded the same way. The script exits and leaves the stack running |
| `scripts/web.sh --lan` | The Docker stack, also reachable from phones and other computers on your network (below) |
| `scripts/web.sh --no-seed` | Either mode without the demo account or data |
| `API_PORT=8090 scripts/web.sh` | Native on another API port (Vite follows it) |

The first `--docker` run builds the images and takes a few minutes. Your browser will warn about the certificate there: Caddy signs `localhost` with its own local certificate authority. Accept the warning for this site.

## Opening it from a phone or another computer

```bash
scripts/web.sh --lan
```

This starts the Docker stack as `--docker` does, but listens on every network interface instead of only this machine, and gets certificates for this machine's network addresses. It prints the addresses to open, for example:

- https://localhost:18443 on this machine, as before
- https://192.168.1.20:18443 (this machine's IP address)
- https://your-mac.local:18443 (its Bonjour name; works from Apple devices and most others)

On each device, accept the certificate warning (Caddy's local certificate authority isn't trusted there). The stack makes a new authority each time it's recreated, so devices warn again after `stack:down`. It's HTTPS, so the workout screen can keep the phone awake as it would in production.

- The other device must be on the same network. macOS may ask whether Docker may accept incoming connections: allow it.
- If the address is wrong or missing (a VPN, a wired and a Wi-Fi address, a Linux host), set it yourself: `LAN_HOSTS="192.168.1.20, my-host.local" scripts/web.sh --lan`. Run it again if this machine's IP address changes.
- **Use it on networks you trust.** Anyone on the network can open the app, and the demo password is written here. Change the demo password in Settings, or use `--no-seed` and your own account.
- `scripts/web.sh --docker` makes the stack local-only again and keeps its data.

## What the demo account has

An admin called "Demo Lifter" who chose **Push / Pull / Legs** at first sign-in (weekly goal 3), with:

- **Exercises** in every muscle group, some with how-to notes and secondary groups: Bench Press (with an Incline variation), Overhead Press, Lateral Raise, Dip (bodyweight), Cable Row, Lat Pulldown (with a Wide grip variation), Pull-up (assisted), Bicep Curl (with an Incline bench variation), Tricep Pushdown, Back Squat, Romanian Deadlift, Leg Press, Plank and Bike Intervals (both timed).
- **Variants** of every style: straight sets, drop sets (Cable Row, Lateral Raise), timed sets, and two schemes of one variation (Bench Press 4 × 8 and 3 × 12; Bicep Curl 3 × 14 and 4 × 10), each with its own target.
- **A superset,** "Arm finisher": Incline bench curls with Tricep Pushdowns.
- **Routines** in the Push, Pull and Legs groups (two each), one with no group ("Conditioning"), and an empty "Extras" group. Some variants are shared by two routines, so changing a target in one shows in the other.

It also logs about eight weeks of finished workouts (Push A, Pull A and Legs A in turn, three a week), each a little heavier than the last (less assistance on assisted exercises), so History, Today, Analytics and the exercise pages have trends, streaks and PRs to show. Good places to look: Today, Analytics, History, Routines, an exercise page such as Bench Press or Bicep Curl (open a variant's Progression), and Settings.

## Resetting and re-running

- Running the script again leaves an account that already has data alone. It says so.
- To start over natively: stop the script, delete `.local/demo.db` (and its `-wal` / `-shm` files), and run it again.
- To start over on Docker: `cd e2e && npm run stack:down` (stops the stack and **deletes its data**), then `scripts/web.sh --docker`.
- After changing backend or web code in Docker mode, run `scripts/web.sh --docker` again: it rebuilds the images.
- `cd e2e && npm run seed` seeds a running e2e stack directly (the same seed the script uses).

## Addresses

| What | Where |
|---|---|
| Native web app (Vite) | http://localhost:5173 |
| Native API | http://localhost:8080 (`API_PORT`), log in `.local/api.log` |
| Docker web app (through Caddy) | https://localhost:18443 |

Run `docker compose` commands for the Docker stack from `e2e/`, for example `docker compose logs -f api`.

## Signing in as other accounts

Add one with the API's real CLI, which asks for the password twice (at least 12 characters):

```bash
DB_PATH=.local/demo.db .local/pp-api user add --username someone --role member
```

On the Docker stack, from `e2e/`:

```bash
docker compose exec api /api user add --username someone --role member
```

Use `--role admin` for an admin and `--must-change` to be asked for a new password at first sign-in. `user set-password --username <name>` resets a password the same way. A new account starts the way a real one does: the six muscle groups and the split choice. See [first-admin.md](first-admin.md).

`E2E_KEEP_STACK=1 npm test` (in `e2e/`) leaves each test's account on the Docker stack. Their passwords are generated and not kept; reset one with `user set-password` to sign in as it.

## Troubleshooting

- **"Something already answers on port 8080".** Another API, or the Docker dev stack, is running. Stop it, or run with `API_PORT=8090`.
- **The API exits on start.** The script prints the end of `.local/api.log`. An old `.local/demo.db` that fails a migration is the usual cause; delete it.
- **"Wrong username or password".** You changed the password in the app (the script never changes it back), or the Docker stack was recreated with `stack:down` and needs seeding again.
- **"Too many attempts".** 10 wrong passwords in a row lock a username for 15 minutes. Wait, or restart the API, which forgets the lock-out.
- **The certificate warning won't go away (Docker mode).** Expected for Caddy's local certificate authority. Use a regular browser and accept the warning; some embedded browsers don't let you skip it. Native mode is plain HTTP and has no warning.
- **A phone can't connect with `--lan`.** Check it's on the same Wi-Fi (guest networks often block devices from reaching each other), that macOS's firewall allows Docker, and that the printed address is right (`LAN_HOSTS` above). If the `.local` name doesn't resolve, use the IP address.
- **Port 18443 is in use.** Another copy of the e2e stack is running, perhaps from a worktree. Stop it with `docker compose -p plate-pusher-e2e down` (add `-v` to delete its data too).

## How it works

- `scripts/web.sh` and `scripts/lib.sh` build and run everything; the built API (`.local/pp-api`), the database and the log live in the gitignored `.local/`.
- `--lan` layers `e2e/compose.lan.yml` on the stack: the proxy publishes on `0.0.0.0` and uses `e2e/Caddyfile.lan`, which adds this machine's addresses (`PLATE_PUSHER_LAN_SITES`) with certificates from Caddy's internal CA and the same site block. The e2e suite never uses it.
- The native API gets raised rate limits so the seed's burst of requests isn't throttled. That's set by the script only, never in Compose or on the server.
- `e2e/support/seed.ts` is the seed. It creates the account with the API's `user add` CLI (in the container, or with the local binary in native mode), signs in with `POST /v1/auth/login` and writes everything through the public API, the same way the web app does. It touches no database files directly. `E2E_BASE_URL` points it at the API.
