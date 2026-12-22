# AGENTS.md — /e2e

Read the root `AGENTS.md` first. This folder is the end-to-end suite: Playwright driving the real Docker stack. **It is the milestone testing gate** (root §9): a milestone is done only when its specs, and every earlier milestone's, pass.

## Running it

```
cd e2e
npm ci
npx playwright install chromium
npm test                 # builds + starts compose.yml, runs every spec, removes the stack
```

- `E2E_KEEP_STACK=1 npm test` leaves the stack running afterwards; `E2E_SKIP_STACK=1 npx playwright test …` reruns specs against it.
- The stack is its own compose project on its own port, so it never touches the dev stack or its data.
- `npm run seed` adds a demo admin (`demo` / `demo-password-123`, made up) to the running stack with generic exercises, variations, variants, a superset, routines and a few weeks of finished workouts. It leaves an account that already has data alone. `scripts/web.sh` runs the same seed, against a native API with `E2E_BASE_URL` (docs/demo-data.md). Keep it generic and extend it as milestones add data.
- `compose.lan.yml` and `Caddyfile.lan` exist only for `scripts/web.sh --lan` (the stack reachable from the local network). The suite never uses them; keep `Caddyfile.lan`'s local block in step with `Caddyfile`.

## How it works

- Same API and web images as the root `docker-compose.yml`, behind a test-only Caddy (`e2e/Caddyfile`) that loads the app's site block from `/deploy` (the same headers and CSP the host proxy serves), with its own local certificate. Tailscale isn't part of the stack. No auth shortcuts: every test creates a **fresh user** with the real `api user add` CLI and a generated password, and signs in through the real sign-in screen. New accounts choose the Custom split through the API (`onboardSync`, using `curl`) so specs start on Today; `onboarding.spec.ts` passes `onboarded: false` to test the screen itself.
- Tests drive the UI and check results through the API. They arrange data through the API where the UI isn't what's being tested.
- **Two Playwright projects:** `desktop` (1280×800) for planning, history, analytics, import, export and settings, and `phone` (an iPhone-sized viewport with touch) for the workout screen and the phone routine flows. Logging specs run on `phone`.
- The browser runs in a time zone whose date differs from UTC's at the moment of the run, to catch `toISOString()` date bugs.
- One worker.
- `fixtures/database-2.0.0.sql` is a generic database made by the real v2.0.0 API (schema at migration 0011; password hash blanked, sessions removed). `upgrade.spec.ts` builds it with Node's SQLite, restores it with `scripts/restore.sh` and sets a generated password with `api user set-password`. Never edit it to follow a schema change: it stands for databases already in use.
- The stack answers on `https://localhost:18443` and on `https://plate-pusher.localhost:18443`; only the second gets HSTS (the site block never sends it for `localhost`).

## When it runs

- **Not on every PR** (PR checks must stay under 2 minutes; root §9).
- At each **milestone gate**, on demand (`workflow_dispatch`, `.github/workflows/e2e.yml`), and on pushes to `master`.

## Gate coverage

Each milestone adds its acceptance tests here. Keep a test per gate item, named after it, and update this table when a gate changes.

| Gate | Item | Spec |
|---|---|---|
| M0 | Sign in, sign out (revokes the session), wrong password, expired session, forced password change, change password in Settings, lock-out after 10 failures | `auth.spec.ts` |
| M0 | App shell (redrawn in M6, below): the account menu opens Settings and Sign out; Admin shows only for admins; a member can't open Admin | `shell.spec.ts` |
| M0 | `/healthz`, HTTPS, security headers and HSTS on the stack; no CSP violations | `smoke.spec.ts` |
| M1 | Create exercises (weighted, bodyweight, assisted, duration) with several muscle groups and how-to notes; an exercise appears under each of its groups; archive one, delete one without history | `library.spec.ts` |
| M1 | Variations: a new exercise has one unnamed variation and shows no variation step or label; adding a second names both and the display name becomes "Exercise · Variation"; variations with different load types and their own notes; a variation's extra muscle group shows it in that group's picker; rename and archive; the exercise page groups variants by variation | `variations.spec.ts` |
| M1 | Muscle groups: deprecate one in use (hidden from pickers, kept on exercises), restore it, delete an unused one; delete refused when in use | `muscle-groups.spec.ts` |
| M1 | First sign-in: each split creates its routine groups; Skip creates none; the weekly goal is saved | `onboarding.spec.ts` |
| M1 | Change a variant's target load once; every routine using that variant shows it, and other variants of the exercise don't change | `targets.spec.ts` |
| M1 | An exercise used as 3 × 14 in one routine and 4 × 10 in another keeps two variants; the same scheme in two variations is two variants; changing a routine's scheme switches variant without touching the old one | `variants.spec.ts` |
| M1 | Straight, drop and superset targets are independent; one exercise is straight in one routine and a drop set in another | `targets.spec.ts` |
| M1 | A superset with a drop-set member, and a superset with the same exercise twice in different variations; drop targets with falling, rising and mixed steps are accepted; a one-step drop is rejected | `targets.spec.ts` |
| M1 | Routine groups: add, rename, reorder and delete a group (its routines move to No group); "+ Add" on a group prefills it; build, reorder, move, duplicate and delete routines; the variation-then-scheme picker (existing scheme, new scheme, Other variation); New exercise from the picker; Save disabled for an empty new routine | `routines.spec.ts` |
| M1 | Routine created and modified dates: modified changes on add, remove and reorder, not on rename or a target edit | `routines.spec.ts` |
| M1 | Settings: accent colour (presets and custom hex, kept after reload on the same device), weight step, keep-screen-awake; signed-in devices (sign out another session, sign out everywhere else) | `settings.spec.ts` |
| M2 | Log a full routine on `phone` with one-tap Done; the weight stepper follows the weight step setting | `logging.spec.ts` |
| M2 | Shorthand (straight and every drop form, including rising steps), a planned drop set, an unplanned drop, superset rounds with a drop-set member | `logging.spec.ts` |
| M2 | Skip, swap, add, Start Empty Workout | `deviations.spec.ts` |
| M2 | An exercise, variation, variant and superset with logged sets can't be deleted (409), only archived; `load` is locked after history (moved from M1) | `history.spec.ts` |
| M2 | Target prompt (straight and drop): Update changes the target, Keep doesn't; the logged weights are kept either way | `target-prompts.spec.ts` |
| M2 | Reload mid-workout resumes it; a failed set save shows Retry | `logging.spec.ts` |
| M2 | Editing a target or routine afterwards leaves past workouts unchanged; logging doesn't change a routine's modified date | `history.spec.ts` |
| M2 | Today: Resume, the most overdue routine (oldest last done, never-done first; redrawn in M6), Start Empty Workout | `today.spec.ts` |
| M2 | History by week with goal progress and the routine filter; open a workout, edit a set (target unchanged), delete it | `history.spec.ts` |
| M2 | Unanswered target prompts are listed on the finish summary | `target-prompts.spec.ts` |
| M2 | Start Empty Workout and add exercises as you go; logged as an Empty workout, no routine created | `deviations.spec.ts` |
| M3 | Weekly reps and volume across load types (bodyweight counts added weight only, assisted and timed sets add no volume), muscle-group volume (full credit: a three-group set counts in all three groups, once in the total), recent PRs; Today's This week matches | `analytics.spec.ts` |
| M3 | A new PR is called out on the finish summary, survives a reload and shows on Today's last workout | `analytics.spec.ts` |
| M3 | Weekly-goal and muscle-group streaks (any effective group, including a variation's extra group), including a week below goal and the current week (below the goal, then reaching it) | `analytics.spec.ts` |
| M3 | Exercise page: every variant listed and grouped (by variation, drop, in supersets) with its own best and trend; exercise-wide reps and volume, estimated 1RM and PRs per variation (never combined); a variant's progression with the target as a step line and its history; comparing two variants; drop steps as separate lines | `exercise-page.spec.ts` |
| M3 | On a phone, a variant's progression opens as its own view with a way back | `exercise-page.spec.ts` |
| M4 | Import from a Markdown table with a similar name: each parsed row beside its raw line (per-set reps, summed bar weights, assistance weights, notes), problem rows listed with the reason, Import blocked until the similar name is answered (and the new exercises have a muscle group), then imported and undone (the undo prompt names the exercises, variations, variants, supersets and aliases it will delete; workouts, new exercises and the alias are all removed), and undone with the exercises kept (only the workouts go) | `import.spec.ts` |
| M4 | Import can also save a routine (named by the user, built from the workout's exercises in order, workouts linked to it); undo removes it, even when the exercises are kept | `import.spec.ts` |
| M4 | Import similar names: "Same exercise" saves an alias that matches on the next import; "Different" creates a new exercise instead of merging | `import.spec.ts` |
| M4 | Import an `.xlsx` with supersets (members, rounds, notes) and a drop set | `import.spec.ts` |
| M4 | A file without dates asks for the workout's date and routine; the template downloads; a file that isn't a workout table is refused with a reason (`.csv`) | `import.spec.ts` |
| M4 | Pasted text from Notes: the title prefills the date and routine, `15x12x10` is one drop set, `Bar + 5LBS` is 5, `A Superset B` is a superset | `import.spec.ts` |
| M4 | Export: CSV for a date range re-imports to the same sets; JSON backup holds every entity as exact integers and no credentials; exporting changes nothing; another account's data never appears; Settings shows when each was last exported | `export.spec.ts` |
| M4 | Admin adds a user who must change their password at first sign-in (generated initial password, taken username refused) and resets a password (their sessions end); Status shows version, uptime, database size and "None yet" for the backup; members can't open Admin or call its routes | `admin.spec.ts` |
| M4 | Merge exercises: select two, rename the merged exercise, a "can't be undone" warning before anything changes; the sources are gone, their variations (ids unchanged) sit on the new exercise with the source's muscle group the new exercise lacks added to its variation as an extra and its notes kept on the variation, and the routine and logged workout still point at the same variants | `merge.spec.ts` |
| M4 | A variation's notes and extra muscle groups: edited on the exercise page, notes shown under its display name while logging | `merge.spec.ts` |
| M5 | Every security header (full CSP, HSTS with `includeSubDomains`, Referrer-Policy, Permissions-Policy, COOP, CORP) on the app, assets, `/healthz` and the API; no plain HTTP; 413 for an oversized body with and without a token; the per-user expensive-route limit answers 429 with `Retry-After` | `security.spec.ts` |
| M5 | `api backup now` writes a snapshot into the backup folder (no temporary file left); Status shows backups on and the newest snapshot | `backups.spec.ts` |
| M5 | Restore from a snapshot with `scripts/restore.sh`: data and sign-in are as at the snapshot, and an account made after it is gone | `restore.spec.ts` |
| M5 | Accessibility: axe (WCAG 2.0–2.2 A and AA) on sign-in and every main screen with each preset accent, and on the phone workout screen; keyboard focus always visible; set controls at least 48px tall | `a11y.spec.ts` |
| Post-M5 | Accessibility beyond the main screens (2.7.2): axe (WCAG A and AA, plus best practices) on routine editor, exercise and variant, past workout, finish summary, workout, import review, settings sections and dialogs, at 1280px and 320px; no sideways scroll at 320px; first sign-in's split moves with arrow keys | `a11y-deep.spec.ts` |
| Post-M5 | Sets to failure: a 3 × Failure routine logged with and without a count; importing `12x10xMax` and exporting it back | `failure.spec.ts` |
| Post-M5 | Sharing (#202): user A shares a routine and a workout; user B previews, answers a new name, imports the routine copy, saves the workout as a routine (history stays empty), then undoes | `share.spec.ts` |
| Post-M5 | Global search: an exercise and a variation (archived too) link to the exercise page; a routine and a finished workout are found by an exercise inside them ("Includes …"); every word must match; "/" focuses the box; `?q=` survives a reload; the no-results message; usable at phone width. `/search` with results is in the axe pass | `search.spec.ts`, `a11y.spec.ts` |
| Post-M5 | Settings sections (#184): the section menu and deep links (an unknown section lands on Account); on `phone`, the grouped list opens each section with a way back; the weekly goal follows the account while accent and weight step stay on the device; add, rename and reorder muscle groups (deprecate and delete ask first); undo an import from Data after its confirm; members see no Server group and `/settings/backups` sends them to Account | `settings.spec.ts`, `muscle-groups.spec.ts` |
| Post-M5 | Settings → Backups (admins only): **Back up now** shows its busy state, then "Saved on the Mac mini to" with the stack's `BACKUP_HOST_DIR` path and the `scp` line for `BACKUP_SSH_HOST`; the snapshot is listed as Manual and is in the API's `/backups`; the Server group on `phone`; a member gets `403` on `/v1/admin/backups` | `admin.spec.ts` |
| Post-M5 | Import review edits: one bulk edit fixes several problem rows, skip with undo and redo, revert to file and undo it, the history sheet, the changes kept after reload; the import leaves the skipped row out and history shows the fixed sets | `import-edit.spec.ts` |
| M6 | Desktop dock: the seven screens in order, each opens and is marked current; the avatar menu shows name and @username, opens Settings and Admin (admins only, marked current) and signs out | `shell.spec.ts`, `auth.spec.ts` |
| M6 | Phone tab bar (Today, Routines, Start, History, More); More lists the other screens (Admin only for admins), keeps More current and signs out; the Start sheet (Esc closes it) starts a routine on `/workout` with no tab bar, and the centre button then reads Resume | `shell.spec.ts` |
| M6 | Today lists one routine per group, groups most overdue first (never done first), only the first row highlighted; "N more routines" expands a group (`aria-expanded`) and Show less collapses it | `today.spec.ts` |
| M7 | A new exercise has one unnamed variation and no variation step or label; adding a second names both, and the display name shows in the routine and while logging | `exercise-groups.spec.ts` |
| M7 | Weighted and Assisted variations of one exercise log and show PRs in their own terms (finish summary by display name, exercise page rows; no est. 1RM for the assisted one) | `exercise-groups.spec.ts` |
| M7 | A three-group exercise counts in full in all three groups' volume and streaks, and once in the week total | `analytics.spec.ts` |
| M7 | Archiving down to one variation hides its name everywhere; restoring the other brings it back | `exercise-groups.spec.ts` |
| M7 | A 2.0.0 database (`fixtures/database-2.0.0.sql`, at migration 0011) restored into the stack upgrades on start; every past workout still shows with every segment unchanged, a lone "Standard" is unnamed, and two variations keep their names | `upgrade.spec.ts` |
| Post-M7 | Move or merge a variation: one added to the wrong exercise moves to the right one with its id, routine and logged workout; a single-variation exercise merges into another's variation with the same scheme, the two become one variant with both histories and the kept target, and the exercise is gone | `merge.spec.ts` |
| Post-M7 | Drag and drop: routines within a group, to another, to an empty one and to No group, and groups; an exercise, and one variation, from the library panel to its place; cards by pointer and keyboard; Esc puts a row back and keeps the dialog open; on `phone`, workout entries by touch keep the current entry and stay after a reload; no CSP violations | `drag.spec.ts` |

### Manual checklist (each gate)

- Log a real workout on the owner's phone over Tailscale (from M2).
- Check charts look right with the default and a non-default accent (from M3).
- Import a real file of your own notes and check each parsed row against its raw line in review; export the CSV, open it in a spreadsheet, and import it into a fresh account (M4).
- Compare the built screens with the design canvas (root §1) at desktop and phone width (each gate).
- Restore a backup to a fresh stack (M5).
- Migrate a copy of a real backup to 0012 (`api migrate`), then open an exercise page and a past workout (M7).
- Open the app on its own tailnet hostname from the phone and a laptop, with a valid certificate (M5).
- Settings → Backups on the Mac mini with `BACKUP_GROUP_GID` set: Back up now, run the shown `scp` line from a Mac without `sudo`, and restore that file with `scripts/restore.sh` on a test stack; record it in `docs/backups.md`'s restore log (#183).

## Rules

- Generic fixtures only: no real names or real workout history.
- Generate test credentials in the test; never use a real account or password.
- Don't add `waitForTimeout`; wait on a locator, response or URL.
