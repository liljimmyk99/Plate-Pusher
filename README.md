# Plate Pusher

A personal workout planner and tracker: keep a library of exercises, build routines from them (supersets and drop sets included), log every set on your phone at the gym, and review history and strength progression on a bigger screen. Self-hosted, reached over Tailscale.

Requirements, scope and decisions live in [AGENTS.md](AGENTS.md); each folder has its own `AGENTS.md`.

## Layout

| Folder | What |
|---|---|
| `backend/` | Go API, SQLite migrations, Dockerfile |
| `web/` | React app (Vite, shadcn/ui, the Forge theme) |
| `api/` | OpenAPI spec, the contract both sides generate code from |
| `e2e/` | Playwright suite on the Docker stack (milestone gates) |
| `docs/` | Running locally, demo data, first admin, security, hosting on the shared Mac mini (`shared-host.md`) |
| `scripts/` | `web.sh`: run the app locally with a demo account |
| `deploy/` | The site block for the Mac mini's host reverse proxy |

## Try it with demo data

```bash
scripts/web.sh
```

Then open http://localhost:5173 and sign in as `demo` / `demo-password-123` (made-up, local only). More in [docs/demo-data.md](docs/demo-data.md).

## Quick start

```bash
docker compose up -d --build
docker compose exec api /api user add --username <you> --role admin
```

Then open http://127.0.0.1:8180 and sign in. More in [docs/running-locally.md](docs/running-locally.md) and [docs/first-admin.md](docs/first-admin.md).

## Checks

```bash
make check        # the PR checks: spec lint, Go vet and tests, web lint, types and tests, generated code
make generate     # after changing api/openapi.yaml
```

```bash
cd e2e && npm ci && npx playwright install chromium && npm test   # the milestone gate
```
