# Hosting on the Mac mini (a shared home server)

Since 2026-12-04, Plate Pusher runs on the owner's 2012 Mac mini (Ubuntu Server) next to Penny Pincher, at **`https://macmini/plate-pusher/`** on the home network only. Nothing on the mini listens on the internet. This page lists each infrastructure change that setup needed, and why. The decision is in AGENTS.md §10 ("Hosting on the Mac mini"). It settles the host proxy part of that decision, and leaves the Tailscale part open.

## How a request reaches the app

1. The browser connects to `https://macmini/plate-pusher/…` (or the mini's LAN IP).
2. The **host's edge proxy** answers on the LAN IP, ports 80 and 443. It's a Caddy stack in `/opt/stacks/edge`, outside this repo. It terminates TLS with Caddy's internal CA, strips `/plate-pusher`, and forwards to a loopback-only site on the same Caddy.
3. That loopback site imports **`deploy/plate-pusher.caddy`** unchanged. It adds the access-log filter, HSTS, CSP and the other headers, then proxies to the web container on `127.0.0.1:8180`. The web container forwards `/v1` and `/healthz` to the API.
4. The database and `.env` live in `/srv/plate-pusher` on the host's LUKS2 volume. After each reboot the volume is unlocked by hand with the host's `srv-unlock` script, which then starts every app.

The edge's site for this app looks like this:

```caddyfile
macmini, 192.168.1.x {
	redir /plate-pusher /plate-pusher/ 308
	handle_path /plate-pusher/* {
		header ?Cache-Control "no-cache"
		reverse_proxy 127.0.0.1:8190
	}
}

http://:8190 {
	bind 127.0.0.1
	import /sites/plate-pusher.caddy   # this repo's deploy/plate-pusher.caddy, mounted read-only
}
```

## Changes and why

| Change | Where | Why it was needed |
|---|---|---|
| The database is bind-mounted from `/srv/plate-pusher/data` in place of the `api-data` volume, and the API reads `env_file: /srv/plate-pusher/.env` | `docker-compose.prod.yml` | A named volume lives under `/var/lib/docker` on the OS disk, which is not encrypted on this host. The workout data must be on the encrypted volume. Docker stays on at boot for the other apps and dashboards. `/srv` is immutable (`chattr +i`) until it's unlocked, so an API that restarts early can't create an empty database on the bare mount point. |
| `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env`, and the checkout's `.env` is a symlink to `/srv/plate-pusher/.env` | `.env.example` | `srv-unlock` runs plain `docker compose up -d` in each stack, so the override has to be picked by `.env`, not by `-f`. While `/srv` is locked the link points at nothing, and the unlock script skips the stack instead of starting it without its data. |
| `BASE_PATH` build arg: Vite's `base`, the router's `basename` and the API client's base URL | `web/vite.config.ts`, `web/src/App.tsx`, `web/src/api/client.ts`, `web/src/auth/api.ts`, `web/Dockerfile`, `docker-compose.prod.yml` | The apps share one origin (`https://macmini`), each under its own path, so the single-page app has to load its files, route, and call `/v1` under `/plate-pusher/`. The default, `/`, leaves dev, e2e and a host with a name per app unchanged. |
| The web manifest uses `start_url: "."` and relative icon paths | `web/public/manifest.webmanifest` | Absolute paths would send an installed app and its icons to `https://macmini/`, which is the edge's links page, not this app. |
| The host proxy is a path-based edge on the home LAN with its own internal CA, not yet a tailnet hostname | AGENTS.md §10, `docs/security.md` | The mini isn't on Tailscale yet. Using paths gives both apps the addresses the owner wanted, with one certificate to trust per device. The site block is the same file, so the headers and CSP tested in e2e are still the ones served. |

`deploy/plate-pusher.caddy` needed no change beyond its header comment. Its `log` directive can't go inside a `handle` block, so the edge imports it into a site of its own on loopback instead.

## Trade-offs accepted

- **Shared origin with Penny Pincher.** Both apps run on `https://macmini`, so they share browser storage and the CSP's `'self'`. Their storage keys don't collide: this app uses `plate-pusher.session-token` and `prefs`. But a script running in either app could read the other's session token. The CSP still blocks inline and third-party script, which is what stops such a script. A hostname per app (Tailscale Services, root §10) would remove this risk.
- **Per-IP rate limits see the proxy, not the device.** Behind the edge, every request reaches the API from the same Docker gateway address. The per-IP limits, including the one that bounds username lock-outs, therefore apply to the whole home network at once. That's stricter, not weaker, but one busy device can slow sign-in for others.
- **Certificates come from the edge's internal CA.** Each Mac or phone trusts the edge's root certificate once, or accepts a warning.
- **HSTS covers the whole `macmini` host.** That's fine, because every app on it is served over HTTPS.
- **Container logs stay on the OS disk.** The access log drops query strings, tokens, cookies and the Referer, and the API never logs workout data, so this exposes only ids, IPs and paths.
