# AGENTS.md — /api

Read the root `AGENTS.md` first. This folder holds the OpenAPI spec (`openapi.yaml`, OpenAPI 3.1), the single contract between the backend and the web app.

## Rules

- **Spec first:** any change to request/response shapes starts here. Then update the backend, then the web app, ideally in one commit.
- Keep the spec valid and in one source of truth; clients generate their types from it.
- Lint from this folder with `npx @redocly/cli lint` (config in `redocly.yaml`). It must pass with no errors or warnings; an intentional exception goes in `.redocly.lint-ignore.yaml` with a comment saying why.
- Version routes under `/v1`.

## Codegen (spec → backend → clients)

1. Edit `openapi.yaml` and lint it (`npx @redocly/cli lint` from this folder).
2. Run `make generate` from the repo root. It writes `backend/internal/api/openapi.gen.go` and `unimplemented.gen.go` (oapi-codegen, pinned as a `tool` in `backend/go.mod`) and `web/src/api/schema.gen.ts` (openapi-typescript). Never edit generated files.
3. Implement the backend: `internal/http.Server` implements the generated `StrictServerInterface`; an operation it doesn't override answers `501 not_implemented`.
4. Update the web app against the new types.
5. Commit the spec, the generated files and the code together. CI's freshness check (`make check-generate`) fails if generated code is stale.

## Conventions

- **Weights:** integers in hundredths of a pound (`integer`, int64). Never negative (`400 negative_weight`). What a weight means comes from the variation's `load`: the weight lifted (`weighted`), added weight (`bodyweight`, `0` = BW) or assistance (`assisted`, lower is better). Never decimals or strings, including in the JSON export.
- **Durations:** integer seconds.
- **Dates:** calendar dates as `YYYY-MM-DD`, no time zone. Timestamps (`started_at`, `finished_at`, `created_at`, `updated_at`, `last_used_at`) are RFC 3339 in UTC.
- **IDs:** opaque strings.
- **Auth:** an opaque session token (from `POST /v1/auth/login`) sent as a bearer token on every route except `/healthz` and `auth/login`. All data is scoped to the authenticated user; `user_id` is never accepted from the client.
  - Auth errors: `401 unauthenticated`, `401 session_expired` (older than 30 days), `401 invalid_credentials` (login only, one generic answer), `403 password_change_required` (every route except `auth/password`, `auth/logout` and `me`).
  - Tokens are opaque strings; clients never parse them. No route accepts or returns a password hash or token hash.
- **Errors:** one error body (`code`, `message`, optional field `details`) across all routes. Clients branch on `code`, never `message`. Reorder routes are `PUT …/order` with every id once. Actions are sub-paths (`POST …/{id}/archive`, `…/duplicate`), not `:verb` suffixes, so the standard-library router can match them.
- **Limits:** any route can return `413 request_too_large` and `429 rate_limited` (with `Retry-After`), described once in the spec's conventions.
- **Lists:** paginated where they grow without bound (workouts, sets); filterable by date range.
- **Derived numbers** (volume, estimated 1RM, PRs, totals, "suggested routine") are computed by the API and returned read-only; clients never store them.
- **Per-device preferences** (accent colour, weight step, keep screen awake) are not in the API; the web keeps them locally.

## Resources (v1)

- `auth` (same as Penny Pincher): `POST auth/login`, `POST auth/logout`, `POST auth/password`, `GET me` (includes `display_name`, `role`, `onboarded`)
- `sessions`: `GET sessions` (the user's own: id, device label, created at, last used at, `current` flag), `DELETE sessions/{id}` (sign one out; the current one is the same as logout), `POST sessions/revoke-others`
- `muscle-groups`: list (with `deprecated` and exercise count), create, rename, reorder (`PUT muscle-groups/order`), `POST …/{id}/deprecate`, `POST …/{id}/restore`. Deleting one in use is `409 muscle_group_in_use` (suggest deprecating). Deprecated groups are excluded from pickers with `?include_deprecated=false` (the default for pickers) and always included in history and analytics.
- `exercises`: CRUD, archive and unarchive. Body includes `name` and `muscle_group_ids` (at least one, no duplicates; `400 muscle_groups_required`). Creating one also takes `first_variation` (`tracking`, `load`, `notes`, `extra_muscle_group_ids`) and creates it **unnamed**. Each exercise returns its variations with `display_name`. Deleting one with logged sets is `409 exercise_has_history` (suggest archiving).
  - `GET exercises/{id}/page`: everything the exercise page needs in one call: the muscle groups; the overview (weekly reps and volume, last done, for the whole exercise); every variation with its notes, load, tracking, extra and effective muscle groups, its **own** estimated 1RM series and PRs, and its variants (straight then drop); and per superset (with the superset's other members named). Each variant carries its variation, `display_name`, scheme, target load, the routines using it, last done, best, and a short trend series.
  - `POST exercises/merge` merges two or three exercises into a new one.
- `variations`: under an exercise: create, update, reorder, delete, archive and unarchive, and `POST variations/{id}/move` (to another exercise, or merged into another variation). Fields: `name` (nullable), `tracking`, `load` (`weighted` | `bodyweight` | `assisted`), `notes` (how-to), `extra_muscle_group_ids` (groups already on the exercise are ignored). Each returns `display_name` and `effective_muscle_group_ids`.
  - Creating a variation needs `name`; if the exercise's only variation is unnamed, it also needs `existing_variation_name`, applied in the same transaction (`400 variation_name_required`). A name can't be cleared while the exercise has two or more variations (same error).
  - `load` can't change once the variation has logged sets (`409 load_locked`). Names are unique per exercise (`409 variation_exists`). Deleting one with variants that have logged sets is `409 variation_has_history`.
- `variants`:
  - `POST variants` (exercise, variation, context, style, scheme, target load), returning the existing variant with `409 variant_exists` if that scheme already exists for that variation and context. Drop variants need at least two steps (`400 drop_too_short`); there is no direction rule. Drop is `weight_reps` only (`400 drop_needs_weight_reps`).
  - `GET variants?exercise_id=` lists an exercise's variants (isolated and superset) with the routines using each.
  - `PATCH variants/{id}`: the target load only (`target_weight`, `target_seconds`, or `step_weights` for a drop). The scheme and variation can't change; a new scheme is a new variant.
  - Archive and unarchive; deleting one with logged sets is `409 variant_has_history`.
  - `GET variants/{id}/progression` (working weight or step weights or duration per workout, the target load over time, estimated 1RM where it applies) and `GET variants/{id}/history` (paged workouts with every set).
- `supersets`: CRUD, archive, `PUT supersets/{id}/members` (the full ordered list; reorder, add, remove). At least two members (`400 superset_too_small`). Members may repeat an exercise with different variations or variants; the same variant can't appear twice (`400 superset_duplicate_member`). Each member is a variant whose context is this superset, sent as a `scheme` (got or created inside the superset, in the same transaction) or kept by `variant_id`. `409 superset_in_use` when a routine uses it.
- `routine-groups`: CRUD and reorder. Names are unique per user (`409 routine_group_exists`). Deleting a group sets its routines' `group_id` to null in the same transaction.
- `routines`: CRUD (with optional `group_id`), reorder within a group (`PUT routines/order`), move to another group (`PATCH` with `group_id`), and `POST routines/{id}/duplicate` (copies items; new name required). `PUT routines/{id}/items` replaces the ordered item list. Each item is an isolated variant or a superset, never both. Creating a routine with no items is allowed by the API (onboarding does it); the web blocks saving an empty new routine. Each routine returns `created_at`, `updated_at`, `item_count`, `last_done` and `suggested` (true on at most one routine).
- `onboarding`: `POST onboarding` with `split` (`body_part` | `push_pull_legs` | `upper_lower` | `full_body` | `custom`) and `weekly_goal`. Creates that split's empty routine groups and sets `onboarded`. A second call is `409 already_onboarded`. `GET me` returns `onboarded`.
- `settings`: `GET`/`PATCH settings` (`weekly_goal`, 1–7)
- `workouts`:
  - `POST workouts` (from a routine, or empty), `GET workouts` (paged, by date range and routine, including `routine=none` for empty workouts), `GET workouts/current` (the one in progress, if any), `GET`/`PATCH`/`DELETE workouts/{id}`
  - Entries: add, reorder, edit the note, remove an added one, `…/skip`, `…/unskip` and `…/swap` (under `workouts/{id}/entries/{entry_id}`)
  - Sets: `POST`/`PATCH`/`DELETE` on an entry's sets, each with its segments. `POST …/sets/expand` turns shorthand (`3x10 @135`, or `10@135 > 8@115 > 6@95` for one drop set) into sets (and, for an ad-hoc entry, the matching variant), so the web and a future iOS app share one parser.
  - `POST workouts/{id}/finish` returns the summary: totals, new PRs, and the target prompts not yet answered. `GET workouts/{id}/summary` reads it again.
  - `POST workouts/{id}/entries/{entry_id}/target-decision`: `update` or `keep`. Updates the entry's variant: a straight variant's target load becomes the working weight (or duration); a drop variant's step weights become the first logged set's. Never changes the scheme. Never changes a logged set.
  - One workout in progress per user: starting another is `409 workout_in_progress`.
- `analytics`: `GET analytics/weekly` (reps and volume per week, and per muscle group with **full credit** to every effective group, so group totals can exceed the week's total), `GET analytics/frequency` (workouts per week, the weekly-goal streak, per-muscle-group weekly streaks by effective group, days trained this week), `GET analytics/records` (recent PRs, per variant and per variation)
- `search`: `GET search?q=` (exercises with their matching variations, routines, and finished workouts, the workouts paged)
- `imports`: `GET imports/template` (`.xlsx`), `POST imports` (a file, `.md`, `.xlsx` or `.csv`, or pasted `text`; anything else is `400 unsupported_format`), `GET imports`, `GET imports/{id}` (the review), `POST imports/{id}/commit`, `POST imports/{id}/undo` and `DELETE imports/{id}` (cancel).
  - The review returns `rows` (each parsed row beside its raw line, with its problem if it has one), `names` (each exercise name and how it matched: exact, alias, similar or new, with candidates), `needs_date`, and the undo and redo state in `history`.
  - `commit` takes `resolutions`: for each similar or new name, `same` (an existing exercise and, where it has several, the variation) or `new` (with its muscle groups). It is `409 import_decisions_pending` until every such name has an answer. A file without a Date column also needs `date` (and optional `routine`). Every `same` answer saves an alias; no route lists or deletes aliases.
  - `GET imports/{id}/undo-preview` says what an undo would delete; `undo` with `keep_exercises` removes only the workouts and the saved routine.
  - `POST imports/{id}/rows/edit` sets the sent cells (in the import grammar) on the named lines, reads each row again and each row returns its `cells` and `edited`; `…/rows/skip`, `/restore` and `/revert` take lines. `GET imports/{id}/edits` is the history, `POST …/edits/undo` and `/redo` walk it. Each write returns `{review, changed, still_with_problems, history}`.
- `exports`: `GET exports/workouts.csv?from=&to=` (the workout log, one row per entry with Date · Routine · Name · Amount · Weight · Notes in the import grammar, weights as pounds text converted exactly from hundredths) and `GET exports/backup.json` (full backup: muscle groups, exercises with variations, variants, targets and aliases, supersets, routines, workouts; weights as integers). Both stream a file with `Content-Disposition: attachment`. `GET exports/status` returns when each kind was last made.
- `shares`: `GET routines/{id}/share`, `exercises/{id}/share`, `workouts/{id}/share` (finished only) and `shares/library` (every exercise) build a share file, with `?weights=` to leave weights out. `POST shares/preview` reviews one without storing it; `POST shares/import` copies it into the caller's library (`400 invalid_share` for a bad file).
- `admin` (admins only): `GET`/`POST admin/users`, `POST admin/users/{id}/password`, `GET admin/status` (version, uptime, database size, last backup time and size)
  - Backups: `GET admin/backups` (the snapshots and any run in progress), `POST admin/backups` (`409 backup_running`, `409 backups_off`), `GET admin/backups/{id}/events` (progress as Server-Sent Events)
- `/healthz` (no auth)
