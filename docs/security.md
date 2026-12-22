# Security

Policy: root `AGENTS.md` §4 (tenancy), §8 (non-functional requirements) and §10 (decisions). This page lists the security measures in the project, where each lives, what is still planned, and the risks we accept. Auth is the same design as Penny Pincher's.

A change that adds, removes or weakens a measure updates this page in the same change (root §9).

## Threat model in one paragraph

Plate Pusher holds personal workout data for a handful of admin-created users on one self-hosted Mac mini reached only over Tailscale or, for now, the home network (`docs/shared-host.md`). The main threats are someone on the tailnet (or a compromised device on it) reading or changing a user's data, one user seeing another's data, stolen sessions or passwords, workout data leaking into logs, and the server being taken over through a vulnerable dependency. The design doesn't try to protect a running server from someone who already has root on it.

## Measures in place

### Authentication and access control

| Measure | Where |
|---|---|
| Sign-in is the app's own username and password. Passwords are hashed with **argon2id** (64 MiB, 3 passes; parameters stored in each hash); at most 4 hashes run at once. Minimum 12 characters (`400 weak_password`). No route returns a password or hash, and none is logged. | `backend/internal/auth/password.go` |
| Every API request needs a session token in `Authorization: Bearer`, checked against the `sessions` table on every request. The only exceptions are `GET /healthz` and `POST /v1/auth/login`. | `backend/internal/auth/middleware.go`, `backend/internal/store/sessions.go` |
| **Sessions:** login issues a random 256-bit token; only its SHA-256 is stored. Sign-out, a password change or reset delete session rows, so access stops at once. Each session stores a short device label derived from the user agent ("iPhone · Safari"); the raw user agent is never stored or logged. | `backend/internal/store/sessions.go`, `backend/internal/auth/device.go` |
| **Signed-in devices:** Settings lists the user's own live sessions (`GET /v1/sessions`) and can sign one out (`DELETE /v1/sessions/{id}`, scoped to the caller's user, another user's session is `404`) or every session but the caller's (`POST /v1/sessions/revoke-others`). Revoking deletes the row, so the token stops working at once. | `backend/internal/store/sessions.go`, `backend/internal/http/settings.go` |
| **Session lifetime:** 30 days from sign-in, not extended by use; then `401 session_expired`. An hourly job deletes expired rows. | `backend/internal/store/sessions.go`, `backend/cmd/api/main.go` |
| **Login protection:** a wrong password and an unknown username get the same `401 invalid_credentials`, and an unknown username still costs one argon2id hash (dummy hash), so neither the response nor its timing reveals which usernames exist. Hash comparison is constant-time. Logins are rate limited per client IP and per username (`429 rate_limited` with `Retry-After`). After 10 failed sign-ins in a row a username is locked for 15 minutes. Failures are logged as `auth_failure` with the client IP and, for a known user, the user id; never the username or password. Trade-off: anyone who can reach the app can lock a known username for 15 minutes. | `backend/internal/http/auth.go`, `backend/internal/http/limits.go`, `backend/internal/ratelimit` |
| **Accounts:** no sign-up. Accounts are created only by an admin with `api user add` or the admin panel's Users tab (`POST /v1/admin/users`, initial password at least 12 characters, hashed with argon2id, `must_change_password` on by default). `api user set-password` and the panel's Reset password (`POST /v1/admin/users/{id}/password`) set a password and sign that user out everywhere. Adding an account and resetting a password are logged as `admin_action` events with ids only, and share the per-user "expensive" rate limit. Passwords are prompted for (or read from stdin), never taken from a flag. A user with `must_change_password` can only change it, read `/v1/me` and sign out (`403 password_change_required`). | `backend/cmd/api/user.go`, `backend/internal/http/admin.go`, `backend/internal/auth/middleware.go` |
| **Roles:** `/v1/admin/*` requires `admin`, checked on the server (`403 admin_required`). The web hides Admin from members and shows them "Page not found". | `backend/internal/auth/middleware.go`, `web/src/pages/settings/SettingsPage.tsx` |
| **Delete all data:** `DELETE /v1/me/data` removes only the caller's own training data, needs the typed word `DELETE` in the body, and is logged as an `account_action` with the user id only. It doesn't ask for the password again, so a stolen session token can wipe that user's data; nightly backups are the way back. | `backend/internal/store/account.go`, `backend/internal/http/account.go` |
| Routes not built yet return `501 not_implemented`, but only after authentication. | `backend/internal/http/server.go` |
| **Tailscale is the network layer only.** The API never reads `Tailscale-User-*` headers; Funnel stays off. | `backend/internal/auth/middleware.go` (tested) |
| **Web tokens:** kept in `localStorage`, read and written only by `web/src/auth/api.ts`, removed on sign-out and on any `401`. The strict CSP and React's escaping protect it from scripts. | `web/src/auth/api.ts` |
| **No CSRF exposure:** auth is a bearer header, not a cookie. No CORS headers are sent. | — |

### Tenancy

| Measure | Where |
|---|---|
| Every table has `user_id`; every query filters on the authenticated user's id from the verified token, never from the request. Composite foreign keys `(x_id, user_id)` stop a row from pointing at another user's row. | `backend/internal/store`, `backend/migrations` |

### Input handling

| Measure | Where |
|---|---|
| Every SQL value is a `?` parameter; only constant fragments are ever joined. | `backend/internal/store` |
| Request types are generated from the OpenAPI spec, so malformed bodies are refused with `400` before handlers run. | `api/openapi.yaml`, `backend/internal/api` |
| **Body caps:** every request body is wrapped in `http.MaxBytesReader` (1 MB, or 5 MB for the import upload `POST /v1/imports`); over the cap is `413 request_too_large`. The proxy caps `/v1/*` at 12 MiB as a backstop. | `backend/internal/http/limits.go`, `deploy/plate-pusher.caddy` |
| **Import files:** only `.md`, `.xlsx` and `.csv` are read, by extension, and only in memory; nothing is written to disk or executed. An `.xlsx` is checked for its declared uncompressed size before it is opened and read with excelize's unzip limits (32 MB in total, 16 MB per XML part), so a zip bomb is refused; a file has at most 5,000 rows and cells are clipped to 500 characters. Upload, commit, undo and the exports share the stricter per-user "expensive" rate limit. A file's name and contents (and the names, weights and notes parsed from them) are never logged; a failed parse logs only an error type. | `backend/internal/imports`, `backend/internal/http/limits.go`, `backend/internal/http/imports.go` |
| **Import review edits:** an edit that would grow an import's stored rows past 16 MB is refused (`400 import_too_large`), and the history keeps at most 100 steps and 200,000 row snapshots. Its undo and redo use the normal per-user limit. | `backend/internal/store/import_edits.go`, `backend/internal/http/limits.go` |
| **Import review changes:** `POST /v1/imports/{id}/rows/edit`, `/skip`, `/restore`, `/revert`, `GET …/edits` and `POST …/edits/undo`, `/redo` require a session, are scoped to the signed-in user in every query (another user's import is `404`) and work only while the import is in review (`409`). A request names at most 5,000 lines, a cell is at most 500 characters, and the 1 MB body cap applies. **Stored snapshots:** undo keeps the changed rows as they were (cell contents) in `import_edits`, at most 100 steps and 200,000 rows per import; they are deleted when the import is committed or cancelled, and until then are in the nightly backups like the rest of the database. Cell contents are never logged. | `backend/internal/store/import_edits.go`, `backend/internal/http/imports_edit.go`, `backend/migrations/0010_import_edits.sql` |
| **Exports:** read-only and scoped to the signed-in user in the query; only the kind and time of the last export are stored, never contents. The CSV writer prefixes a text cell that starts with `=`, `+`, `-` or `@` with an apostrophe so a spreadsheet can't run it as a formula. The JSON backup holds no password, hash, token or session and is read in one snapshot; an export that fails after it started aborts the connection so a short file never looks complete. Exports are streamed (no write deadline) and share the per-user "expensive" rate limit. | `backend/internal/imports/export.go`, `backend/internal/store/exports.go`, `backend/internal/http/limits.go` |
| **Rate limits:** per client IP before the token is checked, per user after auth; `429 rate_limited` with `Retry-After`. A stricter per-user "expensive" limit covers `POST /v1/auth/password` (so a stolen session can't guess the current password quickly), `POST /v1/admin/users` and `…/{id}/password`, `POST /v1/imports`, `…/{id}/commit` and `…/{id}/undo`, `POST /v1/shares/preview` and `/import`, `GET /v1/shares/library`, and every `GET /v1/exports/*`. Overridable only through `RATE_LIMIT_*` env vars, and **only in test mode** (`APP_TEST_MODE=1`): the server ignores them otherwise, so a production environment can't loosen them. Only the e2e stack and the local demo script (`scripts/lib.sh`, for its own `.local/demo.db` API) set test mode; never the root Compose file or the server. | `backend/internal/http/limits.go`, `backend/internal/config` |
| **Share files** (#202): `POST /v1/shares/preview` and `/v1/shares/import` take a JSON share from the user (pasted or uploaded, decoded in the browser). The body is capped at 1 MB and the browser stops decoding a `pp-share:` line at 1 MB of JSON; counts are capped (200 exercises and 500 variants, or 1,000 and 5,000 for a file of all exercises); every field, ref, scheme and weight is validated (`400 invalid_share`); every row is created for the caller only, in one transaction. Share contents are never logged. A share never contains ids, usernames, history or aliases. | `backend/internal/http/shares.go`, `backend/internal/store/shares.go` |
| Slow clients: `ReadHeaderTimeout` 5 s, read and idle timeouts 2 min, a 30 s write deadline per response. | `backend/cmd/api/main.go`, `backend/internal/http/limits.go` |

### Transport and headers

| Measure | Where |
|---|---|
| HTTPS only, with HSTS for one year and `includeSubDomains` (not for `localhost`). On the Mac mini today the host's edge proxy terminates TLS for `https://macmini/plate-pusher/` with its internal CA, and serves this site block on loopback; the app's own tailnet hostname is the target (root §10). | `deploy/plate-pusher.caddy`, `docs/shared-host.md` |
| The `api` and `web` containers publish ports on `127.0.0.1` only; nothing listens on a public interface. The edge proxy uses host networking and publishes no Docker port, so `ufw` (LAN only) applies to it; Docker-published ports would skip `ufw`. | `docker-compose.yml`, `docs/shared-host.md` |
| The e2e/demo stack publishes its proxy on `127.0.0.1` only. The one exception is `scripts/web.sh --lan`, an opt-in for testing from a phone, which publishes it on every interface (`e2e/compose.lan.yml`) and warns that anyone on the network can reach it. Never used by the root Compose file or the server. | `e2e/compose.yml`, `e2e/compose.lan.yml` |
| **Content-Security-Policy:** `'self'` only for scripts, styles, fonts and connections; no inline script, no `eval`, `frame-ancestors 'none'`. Fonts are self-hosted, so no font origin is allowed. Dependencies that would inject a `<style>` element are rewritten to constructed stylesheets. | `deploy/plate-pusher.caddy`, `web/plugins/cspSafeStyles.ts`, `web/src/lib/cspStyleSingleton.ts` |
| `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`; `Server` and `Via` removed; `Cache-Control: no-store` on the API. | `deploy/plate-pusher.caddy` |
| The e2e stack serves through exactly this site block and checks every header, HSTS, the body cap and the rate limits. | `e2e/compose.yml`, `e2e/tests/smoke.spec.ts`, `e2e/tests/security.spec.ts` |

### Containers

| Measure | Where |
|---|---|
| Every container: `no-new-privileges`, all capabilities dropped, read-only root filesystem, memory and pid limits, rotated logs. The API runs as distroless `nonroot`; the web Caddy as uid 10001. | `docker-compose.yml`, `*/Dockerfile` |
| Base images are pinned by digest. The web image also takes Alpine's current security fixes when it is built, and runs a Caddy 2.11.9 we compile with a patched Go, because the official image's binary fails the scan. Go back to the official binary once a newer image passes. | `*/Dockerfile` |

### Backups

Policy and setup: `docs/backups.md`.

| Measure | Where |
|---|---|
| **What a snapshot holds:** a plain, unencrypted SQLite copy of the whole database, including argon2id password hashes, session token hashes and every user's workout data. Treat every snapshot and copy as private. | `backend/internal/backup` |
| **Where it sits:** `BACKUP_HOST_DIR` on the Mac mini's encrypted `/srv` volume, next to the database. The folder is owned by the API's user (uid 65532). By default the folder is `0700` and each file `0600`. | `docker-compose.yml`, `docs/backups.md` |
| **Group read (optional):** with `BACKUP_GROUP_GID` set, the folder is `0750` (setgid on the host) and files `0640`, owned by a dedicated group (e.g. `platebackup`) that holds **only the owner's SSH user**, so the `scp` line works without `sudo`. No other user or service is put in that group. | `backend/internal/backup`, `docker-compose.yml`, `docs/backups.md` |
| **Back up now:** `GET /v1/admin/backups`, `POST /v1/admin/backups` and `GET /v1/admin/backups/{id}/events` require `admin` (`403 admin_required` for members) and share the rate limits of the other admin routes. One run at a time, manual or nightly (`409 backup_running`); `409 backups_off` without `BACKUP_DIR`. It writes only into `BACKUP_DIR`; nothing is uploaded anywhere. | `backend/internal/http`, `backend/internal/backup`, `backend/internal/http/limits.go` |
| **Paths and host names stay in admin responses:** the container path, the host path (`BACKUP_HOST_DIR`) and the SSH host name (`BACKUP_SSH_HOST`) appear only in admin backup responses. A failed run's `error_message` is fixed safe text, and logs keep `backup done` / `backup failed` with the kind, size and error type only. The `scp` line is built only from validated settings, with the path quoted for a shell. | `backend/internal/backup`, `backend/internal/http` |
| **Progress stream:** the events route is Server-Sent Events on the same origin through the proxy, so the CSP's `connect-src 'self'` already allows it; no CSP change. The proxy must not buffer it (`flush_interval -1` on that route, in the web container's Caddy and at the edge). The handler has its own write deadline and stops when the client disconnects. | `web/Caddyfile`, `deploy/plate-pusher.caddy`, `backend/internal/http` |

### Secrets and logging

| Measure | Where |
|---|---|
| Secrets live in `.env`, which is git-ignored. | `.gitignore`, `.env.example` |
| Logs are JSON through a **redacting handler** that blanks any attribute whose key contains `token`, `authorization`, `cookie`, `password`, `secret`, `username`, `user_agent`, `weight`, `reps`, `note`, `exercise`, `alias` or `name`, including inside groups. Handlers log only error types and ids, never workout contents. | `backend/internal/logging` |
| The `http.Server`'s own error lines (panics, TLS and accept errors) are free text, so they are logged as `http server error` with only their kind; the text is dropped. | `backend/internal/logging`, `backend/cmd/api/main.go` |
| The proxy's access log drops query strings, `Authorization`, cookies and the Referer. | `deploy/plate-pusher.caddy` |

### Dependencies

| Measure | Where |
|---|---|
| GitHub Actions are pinned to a full commit SHA (a moved tag can't change what CI runs), and every workflow's token is `contents: read`. Dependabot updates the pins. | `.github/workflows` |
| Dependabot opens weekly grouped update PRs for Go, npm (`web`, `e2e`), Docker images and Actions. | `.github/dependabot.yml` |
| **Scanning:** `govulncheck` on the Go module, `npm audit` on `web` and `e2e`, and Trivy on both built images. High and critical findings fail the job (Trivy: only those with a fix available). Runs weekly, on every push to `master` and on demand; not on PRs, which must stay under 2 minutes. `make scan` runs the dependency scans locally. | `.github/workflows/security.yml`, `Makefile` |

## Pre-deployment checklist (root §8, M5)

Each box is ticked only when the measure is in the code or config and tested where a test is possible.

- [x] Security headers and CSP at the proxy, with HSTS (Transport and headers; `security.spec.ts`)
- [x] Body size caps in the API and at the proxy (Input handling; `limits_test.go`, `security.spec.ts`)
- [x] Rate limits beyond sign-in: per IP, per user and on expensive routes; overrides only in test mode (Input handling; `limits_test.go`, `cmd/api/main_test.go`, `security.spec.ts`)
- [x] Least-privilege containers: non-root, read-only root filesystem, all capabilities dropped, `no-new-privileges`, memory and pid limits (Containers)
- [x] Ports on `127.0.0.1` only (Transport and headers)
- [x] Passwords stored only as argon2id hashes; token checked on every request; data scoped by `user_id` (Authentication, Tenancy)
- [x] Secrets only in a git-ignored `.env` (Secrets and logging)
- [x] Dependency and image scanning in CI; high and critical findings fail (Dependencies)
- [x] Logs never contain passwords, tokens or workout contents (Logging audit below)

## Logging audit (2026-12-03, M5)

Every place the API writes a log line, and what it carries. Nothing logs a request or response body; the API has no access log of its own (the proxy's is filtered, above).

| Call site | Line | Fields |
|---|---|---|
| `cmd/api/main.go` serve | `listening` | port, version |
| `cmd/api/main.go` serve | `backups are off: BACKUP_DIR is not set` | none |
| `cmd/api/main.go` sweepSessions | `session expiry failed` | err_type |
| `cmd/api/main.go` http.Server ErrorLog | `http server error` | kind (panic, tls_handshake, accept, superfluous_write_header, other) |
| `internal/auth/middleware.go` | `session lookup failed` | err_type |
| `internal/auth/middleware.go` LogFailure (from auth, limits) | `auth failure` | event, reason, status, ip, method, path (no query), user_id when known |
| `internal/http/server.go` | `handler failed` | err_type |
| `internal/http/exports.go` | `export failed` | kind, err_type |
| `internal/http/admin.go` | `admin action` | event, action, user_id, target_id |
| `internal/backup/service.go` | `backup done` | kind, size_bytes |
| `internal/backup/service.go` | `backup failed` | kind, err_type |
| `internal/backup/service.go` | `backup skipped` | kind, reason |

Outside the server log: a startup failure prints its error to stderr (configuration and database errors, no user data). The `api user` CLI prints usernames and password prompts to the admin's own terminal (`docker compose exec`), which isn't the container log.

Tests: `logging_test.go` (keys, groups, server error text), `security_log_test.go`, `auth_test.go` (`TestNoSecretsInResponsesOrLogs`, `TestLoginFailureLogsLeakNothing`) and `logging_audit_test.go` (a whole import, a failed parse, both exports and an undo, with marker names, notes, weights and file names, checked on an unredacted handler).

## Exposure audit (2026-12-03, M5)

A check of seven common exposures. None was found; each has a regression test.

| Check | Result | Kept true by |
|---|---|---|
| `.env` in a served container | The web image holds only `dist/` and its Caddyfile (`web/.dockerignore` drops `.env`); the API image is distroless with only the binary. No `.env` is tracked. | `e2e/tests/security.spec.ts` ("no server file…") |
| Source maps | `build.sourcemap: false` in `web/vite.config.ts`; the bundle has no `sourceMappingURL`. | same e2e test |
| Keys in the front end | The web code reads no build-time env (`import.meta.env`/`VITE_`); the only credential is the session token held at runtime. | same e2e test scans the bundle for key patterns |
| A quote in the search box | `?q=` is a bound parameter (`instr(lower(name), lower(?))`); dynamic SQL only joins fixed fragments. React escapes output. | `TestExerciseSearchTakesQuotesLiterally` |
| Unchecked API routes | Every route passes `auth.Middleware`; only `GET /healthz` and `POST /v1/auth/login` skip it (`security: []` in the spec). Unclean admin paths are redirected to the clean path, which is checked. No debug routes. | `TestAdminCheckSurvivesUncleanPaths`, `TestMemberOnAdminRouteIs403` |
| Debug error messages | Unexpected errors answer `500 internal` "Something went wrong." and log only the error type; malformed requests get a fixed message. | `TestNoSecretsInResponsesOrLogs`, logging audit above |
| Fake packages | Every dependency is a known package; every npm lock entry resolves from `registry.npmjs.org` with an integrity hash (except six bundled inside `@tailwindcss/oxide-wasm32-wasi`'s checked tarball); Go modules are pinned in `go.sum`. | `security.yml` (govulncheck, npm audit, Trivy) |

Unknown paths, `/.env` included, are answered with the app's `index.html` (the SPA fallback), so a scanner may report a `200` for them; the body is never the file.

## Still open

- Tailscale Services (or a sidecar) for the app's own hostname, and how the host proxy sits with Tailscale's TLS (root §10, deferred). The host proxy's TLS on the home LAN is done: a path-based edge with an internal CA (`docs/shared-host.md`).

## Accepted risks

- A known username can be locked out for 15 minutes by anyone who can reach the app (bounded by the per-IP limit; the app is reachable only on the tailnet or home network). Behind the Mac mini's edge proxy the per-IP limit sees one address for the whole home network.
- The session token sits in `localStorage`, readable by any script on the page; the CSP is what prevents such a script.
- On the Mac mini the app shares the `https://macmini` origin with Penny Pincher, so a script in either app could read the other's token. Storage keys don't collide, and the CSP still blocks inline and third-party script. A hostname per app removes this (root §10, `docs/shared-host.md`).
- Backup snapshots are not encrypted. They are protected by the encrypted `/srv` volume and file permissions only; any copy taken off the Mac mini (with `scp` or a host `rsync`) is only as safe as the disk it lands on.
- Container logs stay on the Mac mini's unencrypted OS disk. They hold ids, IPs and paths only, never workout data.
