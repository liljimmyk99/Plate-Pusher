# Deploying on the Mac mini

Policy: root `AGENTS.md` §3 and §10 (Hosting). The Mac mini runs Ubuntu Server and Docker. Plate Pusher's Compose stack (API and web) publishes ports on `127.0.0.1` only. The Mac mini's **shared host reverse proxy** fronts it, with the app's own site block from `deploy/plate-pusher.caddy`, and the app is reached only over Tailscale.

> **Not settled yet:** how the app gets its own tailnet hostname and certificate (Tailscale Services or a sidecar), and how the host proxy sits with Tailscale's TLS (root §10, Open). This page covers everything else. Until that is decided, `<app-hostname>` below stands for the app's tailnet hostname (e.g. `plate-pusher.<tailnet>.ts.net`).

> **In use today (since 2026-12-04):** until the mini is on Tailscale, the app is served at `https://macmini/plate-pusher/` by a path-based edge proxy on the home LAN. The checkout lives in `/opt/stacks/plate-pusher`, the database and `.env` on the encrypted `/srv/plate-pusher`, and `docker-compose.prod.yml` is turned on with `COMPOSE_FILE`. `docs/shared-host.md` describes that setup and where it differs from the steps below (run the commands from `/opt/stacks/plate-pusher`, the edge's site block replaces section 4, and `BASE_PATH=/plate-pusher/` is set in `.env`). The backup and restore steps here apply to both setups.

## 1. Check out the code

```bash
sudo mkdir -p /srv/plate-pusher
sudo chown "$USER" /srv/plate-pusher
git clone https://github.com/liljimmyk99/Plate-Pusher.git /srv/plate-pusher
cd /srv/plate-pusher
```

## 2. The host's `.env`

Settings live in `/srv/plate-pusher/.env` on the host, never in git (`.env` is git-ignored).

```bash
cp .env.example .env
chmod 600 .env
```

Set at least:

- `BACKUP_HOST_DIR=/srv/plate-pusher/backups`. Create that folder and give it to uid 65532 first (see `docs/backups.md`).
- `WEB_PORT` / `API_PORT`, only if 8180 / 8181 are taken by another app on the Mac mini.

Rate-limit overrides are not available here; the API ignores them outside test mode (`docs/security.md`).

## 3. Start the stack

```bash
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8180/healthz
```

Both containers listen on `127.0.0.1` only. Confirm nothing is exposed on the LAN:

```bash
ss -tlnp | grep -E ':(8180|8181)\b'
```

Every line must show `127.0.0.1`.

## 4. The host reverse proxy

The shared host Caddy serves the app under its own hostname and imports the app's site block, which adds the security headers, CSP, HSTS, `no-store` on the API, a body-size backstop and a filtered access log:

```caddyfile
<app-hostname> {
	import /srv/plate-pusher/deploy/plate-pusher.caddy
}
```

If `WEB_PORT` isn't 8180, set `PLATE_PUSHER_UPSTREAM=127.0.0.1:<port>` in the host proxy's environment. Reload the proxy (`sudo systemctl reload caddy` or the equivalent for how it runs).

Check from a device on the tailnet:

```bash
curl -sI https://<app-hostname>/healthz
```

The response must include `strict-transport-security`, `content-security-policy` and `cache-control: no-store`. From a device off the tailnet, the hostname must not answer. Tailscale **Funnel stays off**.

## 5. The first admin

```bash
docker compose exec api /api user add --username <you> --role admin
```

Then sign in at `https://<app-hostname>` from a laptop and from the phone. More account commands are in `docs/first-admin.md`.

## 6. After the first start

- Admin → Status shows the version, and the backup taken at start (`docs/backups.md`).
- Set up copying the backup folder off the Mac mini (`docs/backups.md`).

## Upgrading

```bash
cd /srv/plate-pusher
docker compose exec api /api backup now
git pull
docker compose up -d --build --wait
```

Migrations run when the API starts, and a failed migration stops it. To roll back, check out the previous commit, restore the snapshot taken before the upgrade (`docs/backups.md`), and start again.

## Deployment checklist (issue #65)

- [ ] Stack running from `/srv/plate-pusher`, `.env` on the host only
- [ ] Ports on `127.0.0.1` only (`ss -tlnp`)
- [ ] Host proxy imports `deploy/plate-pusher.caddy`; headers present over HTTPS
- [ ] App's own tailnet hostname and certificate (waiting on the open Tailscale decision)
- [ ] Reachable from the phone on the tailnet; not reachable off it; Funnel off
- [ ] First admin created with `api user add`
