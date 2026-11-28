# Running locally

## With the script (demo data included)

```bash
scripts/web.sh              # native: Go API on :8080, Vite on :5173
scripts/web.sh --docker     # the e2e Docker stack on https://localhost:18443
scripts/web.sh --lan        # the Docker stack, also reachable from your local network
scripts/web.sh --no-seed    # any mode, without the demo account
```

Native mode builds the API to `.local/pp-api`, installs web dependencies if needed, regenerates the API types, starts the API on its own database (`.local/demo.db`, log in `.local/api.log`), creates a `demo` / `demo-password-123` admin with sample data, and starts Vite. Ctrl-C stops both. Everything is in [demo-data.md](demo-data.md).

## With Docker Compose

```bash
cp .env.example .env      # optional; the defaults work
docker compose up -d --build
```

- Web app: http://127.0.0.1:8180 (also serves `/v1` and `/healthz` from the API)
- API directly: http://127.0.0.1:8181/healthz

Both ports are bound to `127.0.0.1` only. The SQLite database lives on the `api-data` volume and is migrated on API start.

Create an account to sign in with (there is no sign-up; see [first-admin.md](first-admin.md)):

```bash
docker compose exec api /api user add --username admin --role admin
```

Stop with `docker compose down`; add `-v` to delete the database too.

## Native development

Needs Go (version in `backend/go.mod`) and Node 24+.

```bash
cd backend
mkdir -p ../.local
DB_PATH=../.local/dev.db go run ./cmd/api user add --username admin --role admin
DB_PATH=../.local/dev.db go run ./cmd/api          # API on :8080
```

```bash
cd web
npm ci
npm run dev                                        # Vite on :5173, proxies /v1 and /healthz to :8080
```

## Codegen and checks

After changing `api/openapi.yaml`, regenerate both sides from the repo root:

```bash
make generate
```

`make check` runs the same fast checks as CI (backend vet and tests, web lint, type check and tests, spec lint, generated-code freshness).

## Troubleshooting

- **Port already in use:** set `WEB_PORT` / `API_PORT` in `.env`.
- **"database is locked":** only one API process may use a database file at a time.
- **401 after restarting with a fresh volume:** the session is gone with the database; sign in again.
