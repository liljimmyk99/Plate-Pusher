# Development

Requirements, scope and decisions live in the root [AGENTS.md](../AGENTS.md); each folder has its own `AGENTS.md` with local rules. To get the app running, see [running-locally.md](running-locally.md) and [demo-data.md](demo-data.md).

## Layout

| Folder | What |
|---|---|
| `backend/` | Go API, SQLite migrations, Dockerfile |
| `web/` | React app (Vite, shadcn/ui, the Forge theme) |
| `api/` | OpenAPI spec, the contract both sides generate code from |
| `e2e/` | Playwright suite on the Docker stack (milestone gates) |
| `docs/` | Running locally, demo data, first admin, deploying, backups, security, hosting on the shared Mac mini (`shared-host.md`) |
| `scripts/` | `web.sh`: run the app locally with a demo account; `restore.sh`: restore the database from a backup |
| `deploy/` | The site block for the Mac mini's host reverse proxy |

## Checks

```bash
make check        # the PR checks: spec lint, Go vet and tests, web lint, types and tests, generated code
```

```bash
make generate     # after changing api/openapi.yaml
```

```bash
cd e2e && npm ci && npx playwright install chromium && npm test   # the milestone gate
```
