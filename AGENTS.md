# AGENTS.md — Plate Pusher

Repo: https://github.com/liljimmyk99/Plate-Pusher

Read this file first. It is the source of truth for requirements, use cases, and scope.
If a task conflicts with this file, stop and ask; if the task changes requirements, update this file in the same change.

## 1. Purpose

Plate Pusher is a personal workout planner and tracker. The user keeps a library of exercises, builds routines from them (including supersets), logs each session set by set on a phone at the gym, and reviews history and strength progression on a larger screen. It replaces workouts kept in Apple Notes, where:

- raising the weight for an exercise had to be edited by hand in every workout that used it;
- supersets had no structure, and their weights and reps differ from the same exercises done on their own;
- there were no totals or progression over time.

Delivered as a responsive web app backed by one self-hosted API. A native iOS app is a later phase.

**Design reference:** the shadcn/ui design canvas "Plate Pusher — shadcn design" (https://claude.ai/artifact/VzmAe1m1rihk6oiVY4hh4g). Desktop screens sit in the top row and their phone versions directly below. Where this file and the canvas disagree, this file wins; flag the difference.

**Navigation, Today and the Start sheet (2.0.0):** the canvas "Plate Pusher navigation options" (https://claude.ai/artifact/XTAvMQegqqtPmAE5fpCwxi) replaces the sidebar and Today screens of the canvas above.

## 2. Repo layout (monorepo)

```
/backend    Go API, SQLite migrations, Dockerfile
/web        React app
/api        OpenAPI spec — the contract all clients build against
/e2e        Playwright end-to-end suite on the Docker stack (milestone testing gates)
/docs       supporting notes (running locally, Tailscale, backups, security)
/scripts    web.sh: run the app locally with a seeded demo account (docs/demo-data.md); restore.sh: restore a backup (docs/backups.md)
/deploy     the app's site block for the host reverse proxy, Tailscale Service config, backup notes
AGENTS.md   this file (each folder adds a short AGENTS.md with local rules)
LICENSE.md  PolyForm Noncommercial 1.0.0
docker-compose.yml
```

## 3. Stack

- Backend: Go, SQLite (WAL mode, single API container, DB file on a Docker volume)
- API: REST/JSON, described by OpenAPI in `/api`. Change the spec first, then backend, then clients.
- Web: React + TypeScript, built with Vite and tested with Vitest and Testing Library. UI components are **shadcn/ui** (copied into `web/src/components/ui/` and owned by us, on Tailwind CSS v4), themed with the **Forge** tokens (§10). Fonts are self-hosted from the `@fontsource-variable` packages (Inter, Space Grotesk, JetBrains Mono). The web container (Caddy) serves the built app and forwards `/v1` and `/healthz` to the API, so the app is one origin. Details in `web/AGENTS.md`.
- Auth: the app's own username and password sign-in, the same design as Penny Pincher (§10). The API checks the password (argon2id) and issues an opaque session token sent as a bearer token. No external identity provider.
- Deployment: Docker Compose (API and web) on the owner's Mac mini (Ubuntu Server), reached only over Tailscale. The app has its own tailnet hostname and certificate, and sits behind the Mac mini's shared host reverse proxy (§10).

## 4. Users and tenancy

- v1: a single user. Built for a handful of users later, each with fully private data. No sharing between users: a **share file** (use case 21) is a portable copy the recipient imports, and nothing stays linked.
- Every table has `user_id`, and every query is scoped to the authenticated user. Build this in from day one.
- There is no sign-up. An admin creates accounts (the `api user add` CLI, and the admin panel's Users tab), setting a username and initial password, and can reset a password later. Either can require the person to choose their own at next sign-in. Everyone can change their own password. No email flow.
- Users have a role: `admin` or `member`. Only admins can open the admin panel.
- The network is private: the server is reached over Tailscale, with no port open on the router. Tailscale is only the network layer; the API never trusts its identity headers.
- **New accounts are seeded** with six muscle groups: Legs, Chest, Back, Shoulders, Arms, Cardio. Routines are not seeded; first sign-in asks which split the person follows (§6, use case 14).

## 5. Domain model

The app separates **the plan** (what you intend to lift, which changes over time) from **the log** (what you actually lifted, which never changes when the plan does). Mixing the two is what made Apple Notes fail.

**Units.** Weights are **integers in hundredths of a pound** (135 lb = `13500`, 2.5 lb = `250`). Durations are **integer seconds**. Never use floats for either. v1 is pounds only.

**Load type.** Each variation has a `load` type that says what its weight means:
- `weighted` (default): the weight lifted ("135").
- `bodyweight`: **added weight**; `0` is "BW" and `2500` is "BW + 25" (dips, weighted push-ups).
- `assisted`: **assistance weight**, where **less is better**; `500` is "Assist 5" and `0` is "Unassisted" (assisted pull-ups and chin-ups, any machine that subtracts weight). Use this for pull-ups of any kind done on an assist machine or band.

Weights are never negative. The user's own body weight is never recorded.

The schema is defined in `backend/migrations/`. Those files are the reference for table and column names.

- **User**: id, username (case-insensitive, unique), password hash (argon2id, never returned by the API), optional display name, role (`admin` | `member`), `must_change_password` flag, weekly workout goal (default 3), `onboarded` flag
- **Session**: user, token hash, created at, last used at, and a short device label (from the user agent, e.g. "iPhone · Safari"). One row per sign-in. (An auth session; a workout is a **Workout**.)
- **MuscleGroup**: user, name (case-insensitive, unique per user), sort order, `deprecated` flag. Seeded with the six above. A deprecated group is hidden from pickers and filters for new data but stays on existing exercises, in history and in analytics, and can be restored.
- **Exercise** (the title for a group of ways to do one movement, e.g. "Bicep Curl"): user, name (case-insensitive, unique per user), **one or more muscle groups**, `archived` flag. No one way of doing it is the "right" one: how it is done, how it is tracked and its how-to notes all live on its variations.
  - **ExerciseMuscleGroup**: exercise, muscle group. At least one, all equal, no primary (Dumbbell Pullover: Chest, Shoulders, Back).
  - **ExerciseAlias**: exercise, optional variation, alias (case-insensitive, unique per user). Created when an import review answers "Same exercise" (use case 12), so later imports match that name, and variation, automatically.
- **Variation** (one specific way of doing the exercise, e.g. Bicep Curl → "Neutral Grip Dumbbell", "Neutral Grip Rope", "Wide-Grip Barbell", "Seated"): exercise, optional name, sort order, tracking type (`weight_reps` | `duration`), **load type** (`weighted` | `bodyweight` | `assisted`), optional **how-to notes** (form cues), optional **extra muscle groups**, `archived` flag. Variations group the exercise's variants on its page and are the first choice when picking a multi-variation exercise for a routine, superset or workout.
  - **One variation: works like a plain exercise.** Every exercise has at least one variation. While it has only one, that variation has **no name**, pickers skip the variation step, and no variation label is shown anywhere. A new exercise is created this way.
  - **Two or more: the exercise is a group title.** Adding a second variation names it and, if the first has no name, names the first too, in one step. From then on every variation of that exercise has a name (case-insensitive, unique per exercise) and none is the default. An unnamed variation is allowed only while it is the exercise's only variation.
  - **Display name:** "Exercise · Variation" (e.g. "Bicep Curl · Seated") when the exercise has two or more unarchived variations, otherwise just the exercise name.
  - **VariationMuscleGroup**: variation, muscle group. A variation can **add** muscle groups to its exercise's, never remove one. Its **effective muscle groups** (the exercise's plus its own extras) decide pickers, filters, muscle-group volume and streaks. A muscle group used by a variation is in use.
  - The load type is locked once the variation has logged sets. Variations of one exercise may differ (Dips: Weighted is `bodyweight`, Machine Assisted is `assisted`).
- **Variant** (the plan for one way of doing an exercise): exercise, **variation**, context, style, **scheme**, and a **target load**. The scheme says *how* you do it; the target load says *how heavy*. Exactly **one variant per exercise, variation, context, style and scheme**. Every routine that uses that variant reads this one row, so changing its load once changes it everywhere. Doing 3 × 14 and 4 × 10 of the same exercise are two variants, each with its own weight and its own progression, and 3 × 10 Standing and 3 × 10 Incline are two variants as well.
  - **Context:** `isolated`, or a superset.
  - **Style and scheme:**
    - `straight`, `weight_reps`: scheme is sets × reps ("3 × 14"); target load is one weight ("@ 95").
    - `straight`, `duration`: scheme is sets ("3 sets"); target load is the duration ("60s").
    - `drop`: scheme is sets (usually 1) and the reps of each step ("10 → 8 → 6", at least two steps); target load is the weight of each step. `weight_reps` exercises only. **There is no direction rule**: weight and reps may go up, down or stay the same from step to step (a drop, a reverse pyramid or anything in between). Only "at least two steps" is enforced.
    - **To failure:** any count may be **failure** instead of a number: you keep going until you physically can't. `3 × Failure` (straight reps or timed) has no rep count or target duration, only its weight; a drop step may be failure (`12 → 10 → Failure`). A failure scheme is its own variant, separate from `3 × 10`.
  - A variant is created the first time a routine, superset or workout uses a new scheme for a variation, asking for its target load. Its scheme never changes afterwards: changing "3 × 10" to "3 × 12" in a routine points that item at the 3 × 12 variant (creating it if needed) and leaves the 3 × 10 variant and its history as they were.
- **VariantStep**: variant, position, reps, target weight (drop style only)
- **VariantTarget** (target-load history): variant, set at, and the target load at that time (weight, seconds, or the step weights). A row is added when a variant is created and whenever its target load changes, so progression charts can draw the target over time. Plan only; never read into logged sets.
- **Superset**: user, optional name, `archived` flag. A reusable, ordered group of **two or more** members, done back to back in rounds. Members can be any exercises, **including the same exercise more than once with different variations or variants** (e.g. Standing Curl + Incline Curl).
- **SupersetMember**: superset, position, and a variant whose context is this superset (any variation, straight or drop, any scheme). The same exercises with different variations, schemes or styles are a different superset.
- **Routine**: user, optional **group**, name, sort order within its group, optional notes, **created at**, **updated at** (e.g. "Legs A · Heavy"). `updated_at` changes only when the routine's items change: added, removed or reordered. Logging a workout never changes it, and neither do renaming the routine or editing a variant's target load.
- **RoutineGroup**: user, name (case-insensitive, unique per user), sort order (e.g. "Legs", "Push"). A folder for routines, usually one per split day. Deleting a group moves its routines to **No group**; it never deletes a routine.
- **RoutineItem**: routine, position, and **exactly one of** an isolated variant or a superset. Routine items hold no numbers of their own. The same exercise can be 3 × 14 in one routine, 4 × 10 in another and a drop set in a third.
- **Workout** (a logged session): user, optional routine, routine name at the time, date (`YYYY-MM-DD`, the user's local date), started at, finished at (null while in progress), optional notes, optional import
- **WorkoutEntry**: workout, position, an isolated variant or a superset, status (`pending` while the workout is in progress, then `done` | `skipped`), `swapped_from` (the planned variant, when swapped), `ad_hoc` flag (added during the session), optional notes, and the answer to its target prompt (`update` | `keep`, or none yet)
- **LoggedSet**: workout entry, variant, set number, round number (supersets), and one or more **segments**. Every logged set belongs to the variant it was done as, even when you did a different number of sets or reps than its scheme says; that is what lets history and trends be shown per variant.
- **SetSegment**: logged set, position, weight, and reps or duration seconds. A normal set has one segment. A segment marked **to failure** may carry the reps (or seconds) reached, or no count at all; any set can be marked this way, planned or not. **A drop set is one set with several segments**, in whatever order the weights went.
- **Import**: user, file name, format (`markdown` | `xlsx`), status, counts, timestamps. Workouts it creates point at it so it can be undone.

Rules:
- **Logged sets are history.** Changing a target load, renaming an exercise or variation, or editing a routine never changes a logged set. The one exception is merging two variations (use case 19), which may change which variant a set points at, never its weights, counts or dates. Editing a past workout is allowed (to fix mistakes) and never changes a target load.
- **Every variant is separate.** Bumping 3 × 14 curls doesn't change 4 × 10 curls, incline curls, curls done as a drop set, or the curls inside a curl/pushdown superset, and the reverse.
- **Target prompts:** when a variant is completed in a workout and what was lifted differs from its target load, the app asks whether to update the target load. The answer only decides the target; **the logged weights are always kept**. Prompts not answered during the workout are listed on the finish summary. A prompt never changes a variant's scheme.
  - **Straight:** compares the working weight (the heaviest weight across the entry's sets, the least assistance for an assisted exercise, or the longest duration) with the target load; Update sets the target to it.
  - **Drop:** compares the first logged set's step weights with the target step weights; Update replaces the target weights.
- Any logged set can still have several segments, so an unplanned drop on a straight-set day is logged as it happened. It counts as a straight entry for prompts (its first segment is the working weight).
- **Exercises, variations, variants and supersets with logged sets can never be deleted**, only archived (the one exception is the user's own **Delete all data**, use case 15). Archived ones are hidden from pickers but kept in history and analytics. Unused ones can be deleted.
- **Muscle groups in use are deprecated, not deleted.** A muscle group used by any exercise or variation can't be deleted, only deprecated (and restored). Unused groups can be deleted. Deprecating a group never changes an exercise, a variation, a logged set or past analytics.
- **Muscle-group credit is full.** A logged set counts toward **every** effective muscle group of its variation: a pullover set adds its reps and volume to Chest, Shoulders and Back, and trains all three for streaks. Overall totals count each set once, so per-group numbers can add up to more than the total.
- **Routines can be deleted** at any time; their workouts keep the routine name they were logged under.
- Workout changes (skip, swap, add, different numbers) never change the routine.

## 6. v1 use cases

1. Sign in / sign out with a username and password, change your own password, and the admin user flows (same as Penny Pincher; §4, §10).
2. **Exercise library:** add, edit, archive and delete exercises and set their muscle groups (one or more); add, rename, reorder and archive variations, and set each variation's tracking type, load type, how-to notes and extra muscle groups. A single-variation exercise is edited as one thing (its variation's fields appear on the exercise form). Adding a second variation asks for both names when the first has none. Each exercise has a detail page showing every variation and variant (use case 16). A variation's how-to notes show on the exercise page and under its display name while logging. Two or three exercises can be merged into one (use case 19).
3. **Supersets:** create a superset from two or more members (any exercises, including the same exercise twice with different variations), reorder its members (drag, or the ⋯ menu), and choose each member's variation and variant (style, scheme and target load). Existing supersets can be reused in one tap.
4. **Routines:** routines are listed **by group** (e.g. Legs → Legs A · Heavy, Legs B · Volume), then a **No group** section. Create, rename, reorder and delete groups; create, rename, reorder, duplicate, move between groups and delete routines; add, remove and reorder items (an exercise variant, or a superset). Each routine shows its name, item count, last done, created date and modified date. "+ Add" on a group creates a routine already in that group; the main "+" creates one with no group chosen yet.
   - **Reordering is drag and drop** (§10): groups, routines (also into another group) and a routine's items. On a wide screen (1024px and up) the editor shows the **exercise library** beside the routine: drag an exercise to its place, or click it to add it last. Clicking an exercise with several variations opens them, and each one drags or clicks in on its own. The scheme is asked on drop, and the variation too when the exercise itself was dragged; cancelling adds nothing.
   - **Adding an exercise asks two things:** which **variation** (e.g. Neutral Grip Dumbbell, Seated, or **Other**, which names and creates a new variation, and names the existing one too if it has no name yet), then which **scheme** for that variation: one of its existing variants (straight or drop, showing the routines that use each) or a new scheme, which asks for its target load. For a single-variation exercise the variation step is skipped; **Other** stays available to add a second.
   - A new exercise can be created from the picker (name, muscle groups, tracking, load type, how-to notes, and its first scheme) and added in one step.
   - A new routine can start empty or as a copy of an existing one. It can't be saved without a name and at least one item.
5. **Shared targets:** change a variant's target load in one place (the exercise's page, or any routine that shows it) and see it in every routine that uses that variant.
6. **Log a workout on a phone, mid-session:**
   - Start from a routine. Each entry is prefilled from its variant's scheme and target load.
   - Mark a set done as planned in one tap, or change its weight and reps first.
   - Enter shorthand such as `3x10 @135` (or `3x10 BW`, `3x60s`), which expands into three sets, or `10@135 > 8@115 > 6@95` for one drop set. `F` stands for a count to failure (`3xF @135`, `3x8F BW`; §10).
   - A drop-set entry is prefilled with its steps and target weights. On any set, add a segment to log an unplanned drop.
   - Supersets are logged round by round, one set per member per round.
   - Every set saves to the server as it is logged; reloading the page or switching devices resumes the workout in progress.
   - Finish the workout (shows the summary and any unanswered target prompts) or discard it.
7. **Deviate mid-workout:** skip an entry, swap an exercise for another (logged against the substitute, with a "swapped from" note), add an exercise variant or superset that isn't in the routine, reorder the entries (drag, or the ⋯ menu, in All entries), or do a different number of sets.
8. **Start Empty Workout** with no routine and add exercises as you go. It is logged like any other workout (shown as "Empty workout" in history, counts toward goals, streaks, prompts and PRs) and never creates or changes a routine.
9. **Target prompts** as described in §5.
10. **History:** browse past workouts by week (each week showing its goal progress) with a date range and routine filter; open one to see every set; edit or delete it.
11. **Analytics** (desktop-first, still readable on a phone):
    - Total reps and volume per workout and per week. Volume is weight × reps summed over every segment; bodyweight sets add their reps to total reps and only added weight to volume; assisted sets add their reps to total reps and nothing to volume.
    - Strength progression per variant and per variation over time (use case 16): working weight and estimated 1RM (Epley, `weight × (1 + reps / 30)`, only for sets of 1–12 reps with weight above 0). Estimated 1RM is never combined across variations of an exercise (a rope curl and a barbell curl aren't the same lift).
    - Personal records per variant and per variation: heaviest weight (least assistance for assisted variations), most reps at a given weight, best estimated 1RM (not for assisted variations). A lift that beats both its variant's and its variation's best is **one** PR, the variation's. A new PR is called out on the workout's finish summary.
    - Weekly volume per muscle group, with **full credit** to every effective muscle group of each set's variation (§5).
    - Workout frequency and streaks. Both are counted in weeks, because most people don't train daily (three days a week is common):
      - **Weekly goal streak:** consecutive weeks (Monday to Sunday) with at least the user's weekly workout goal (default 3, set at first sign-in and in Settings). The current week counts once it reaches the goal; until then it doesn't break the streak.
      - **Muscle-group streaks:** for each muscle group, consecutive weeks in which it was trained at least once (any logged set whose variation's effective groups include it).
      - Workouts per week over time, and days trained this week.
12. **Import** past workouts from a Markdown table or a spreadsheet (`.xlsx` or `.csv`), both with **Name · Amount · Weight** columns (format in §10), or **paste text** (a table copied from Notes, or a Markdown table) into the Import tab. Choose a file, drop one on the upload box, or paste; review, then import. An import can be undone. Review shows each row as it was parsed (sets, reps, weights, notes) next to the raw line.
    - Review shows exact matches, **similar names** (each asks "Same exercise" or "Different"), new exercises to create (with a muscle group, or matched to an existing exercise), and problem rows.
    - Names match against exercise names, display names ("Bicep Curl · Seated", in either word order, e.g. "Seated Bicep Curl") and aliases. A name is **similar** when it matches one of those after ignoring case, spaces, hyphens and punctuation, expanding common abbreviations (DB→Dumbbell, BB→Barbell, KB→Kettlebell, OH→Overhead), or within a small edit distance. Import can't start until every similar name is answered.
    - "Same exercise" saves the file's name as an alias on the existing exercise and the chosen variation, so later imports match it automatically. "Different" makes it a new exercise.
    - **Rows can be changed in review, one or many at a time.** Every row (Ready, Problem or Skipped, plus **Edited**) is in one list with a checkbox and **Edit**, with status filters (All, Ready, Problem, Edited, Skipped), a text search over the raw line and cells, and "Select all N matching".
      - **Editing one row** opens a dialog prefilled with its cells, showing the raw line and any problem. Each column is typed as text in the import grammar or filled in by **manual entry** (Name: pick an exercise; Amount: sets × reps, drop steps or timed sets; Weight: weighted, bodyweight or assisted, one weight per drop step; Date: a date picker). Manual entry only writes the grammar text, and the server reads the row again with the same parser. Superset rows are edited as text.
      - **Editing many rows** uses the same dialog with every field empty: only filled fields change, plus **Clear the note** and **Clear the routine**. With superset rows selected it warns that Name, Amount and Weight replace the whole cell. Date and Routine are off for an import without dates.
      - **Skip** leaves rows out of the import (they drop out of the names to answer and the counts); **Restore** puts them back. **Revert to file** restores the uploaded cells and clears Edited, keeping the skipped mark.
      - **Undo / Redo:** each action is one step, listed in a history sheet. Redo brings back only the step just undone, and a new action drops it. An import keeps up to 100 steps and 200,000 row snapshots, and the history is deleted when it is imported or cancelled.
      - Only an import still in review can be changed. Nothing is written to the log, and the file itself is never changed.
13. **Admin panel** (admins only; the Settings → Admin tab, `/settings/admin`): users (add, reset password) and status (version, uptime, database size, last backup). Backups are managed in Settings → Backups (admins only; use case 15), and Status links there.
14. **First sign-in: choose a split.** Before anything else, ask which split the person follows and create an empty **routine group** for each day of it, which they can rename, delete or fill with routines later. Also ask for the weekly workout goal.
    - **Body-part split:** Legs, Chest, Back, Shoulders, Arms
    - **Push / Pull / Legs:** Push, Pull, Legs
    - **Upper / Lower:** Upper, Lower
    - **Full body:** Full Body A, Full Body B
    - **Custom:** no groups; build your own
    The choice only seeds groups; it is not stored or enforced afterwards. Skipping it is the same as Custom.
15. **Settings** (#184), in sections, in this order. Design: the settings canvas "Plate Pusher — settings redesign" (https://claude.ai/artifact/ELdkpKhxPaXdauUDtN1J78). Its layout and Admin have since changed to match Penny Pincher's current Settings (see **Layout**); where they differ, this file wins.
    - **Account:**
      - Profile: display name (editable), @username and role (read-only).
      - Change password, in a dialog.
      - Signed-in devices: list your sessions (device label, signed in, last active, with "This device" on the current one), sign one out, or sign out everywhere else.
      - Sign out.
    - **Preferences:**
      - Weekly workout goal (1–7). Stored on the server.
      - Accent colour: Orange (default), Blue, Green, Red, or a custom hex. Marked "This device".
      - Logging: weight step for the − / + controls (1, 2.5, 5 or 10 lb; default 5), and keep the screen awake during a workout (on by default). Marked "This device".
    - **Muscle groups:** add, rename, reorder, deprecate and restore; delete unused ones.
    - **Data:** export data (use case 17), and the most recent imports, each with **Undo import**, plus a link to Import (use case 12). A **Danger zone** has **Delete all data**, confirmed by typing DELETE: workouts (one in progress included), routines, supersets, exercises and imports go; login, settings, muscle groups and routine groups stay.
    - **Keyboard shortcuts:** an on/off switch for single keys (this browser) and the searchable list (use case 23).
    - **Server:** the address, Connected / Unreachable, Test connection, and the web and API versions.
    - **Admin** (admins only): the admin panel (use case 13).
    - **Backups** (admins only):
      - Status: on, behind (the newest snapshot is over a day old), or off. Last backup, next nightly, and the backup folder's path on the Mac mini.
      - A list of snapshots: time, file, nightly or manual, size, each with its `scp` line.
      - **Back up now**, with live progress (step, bytes done of total, elapsed time). When it finishes, it shows the file's path on the Mac mini and a ready `scp` command, each with a copy button.
      - Restore stays a command on the Mac mini (`scripts/restore.sh`). There is no restore button.
    - **Layout:** on desktop, tabs above the section (Account, Preferences, Keyboard shortcuts, Muscle groups, Data, Admin, Backups) with **Server** on the right; on a phone, the profile row and a grouped list (You, Your lists, Data & server, Admin) that opens each section on its own screen. Members never see Admin or Backups, and get "Page not found" at their addresses.
    - **Confirm dialogs:** destructive actions (delete a muscle group, deprecate, sign out devices, undo an import, delete all data) ask first, in a dialog that says what happens.
    Accent, weight step and screen-awake are per-device preferences kept in the browser; everything else is stored on the server.
16. **Exercise page: every variation, every variant and its trend.** Opening an exercise shows every way it is done:
    - The exercise's **muscle groups** at the top.
    - **Overview** for the whole exercise: weekly reps and volume and the last time it was done. Then **per variation**: its best estimated 1RM over time (comparable across that variation's rep schemes, never across variations) and its PRs.
    - **Variants**, grouped as **Isolated**, then by **variation** (e.g. Neutral Grip Dumbbell, Wide-Grip Barbell, Seated), each with its **how-to notes** (editable), load type and extra muscle groups, holding any number of straight and drop variants; and **In supersets** (each superset with its other members named, e.g. "with Tricep Pushdown"). Each variation has Rename and an Add variant tile; **Add variation** creates a new one (naming the first too if it has no name). A single-variation exercise shows no variation heading: its notes and variants sit directly under Isolated. Each variant shows its scheme and target load, the routines that use it, when it was last done, its best, and a small trend line.
    - Opening a variant shows its **progression** (working weight per workout, or each step's weight for a drop set, or duration, with the target load over time as a step line, plus estimated 1RM where it applies) and its **history** (every workout it was done in, with every set).
    - Variants with no history yet are listed as planned. Archived variants and variations are hidden behind a filter.
    - The target load of any variant can be edited here.
17. **Export data** from Settings:
    - **Workout log · CSV:** one row per workout entry in the import columns (**Date · Routine · Name · Amount · Weight · Notes**), for a chosen date range, so it opens in a spreadsheet and imports back in. The JSON backup is the lossless copy; the CSV writes each set's reps and weights in the Amount/Weight grammar.
    - **Exercises · Share file:** every exercise that isn't archived, with its variations, how-to notes and target weights, as a share file of kind `library` (use case 21). It imports on the Import tab, in the same account or another.
    - **Full backup · JSON:** muscle groups, exercises (with variations, variants, targets and aliases), supersets, routines and every workout in one file.
    - Exports never change data. Settings shows when the last export was made.
18. **Today (landing):** the workout in progress (Resume), this week (goal progress, a Monday–Sunday strip of days trained with today outlined until a workout is finished, streak, volume and reps), Start from a routine, Start Empty Workout, and the last workout.
    - **Start from a routine** shows **one routine per group**: the one gone longest without being done (never done counts as longest; ties keep your own order). Groups are ordered by that routine, most overdue first, and only the first row is highlighted. Routines with no group form their own **No group** section. Each section with more routines has an **N more routines** row, so any routine can be started. Each routine has its own Start button.
19. **Merge exercises:** on the Exercises page, select two or three exercises that are really one movement under different names and merge them into a **new exercise** with a name and muscle groups chosen in the merge dialog (how-to notes live on the variations and move with them).
    - Every variation of every source moves to the new exercise as a variation, named after its source (a source's unnamed variation becomes the source's name; others become "Source · Variation"), and every name can be edited before confirming. Variants, targets, routines, supersets, workouts and logged sets keep pointing at the same rows, so history and trends carry over.
    - A source's muscle groups that the new exercise lacks are added to its variations as extra groups, so every set still counts toward the groups it did before. Tracking, load type and how-to notes already live on the variations and move with them.
    - Source names and their aliases become aliases of the new exercise, so imports still match them. The source exercises are removed.
    - The dialog warns that **a merge can't be undone** before it runs.
    - **Move or merge one variation**, from its Edit menu on the exercise page (or the exercise's Edit menu while it has one variation). Pick an exercise, then keep it as **its own variation** there (named, naming that exercise's unnamed variation too) or **merge it into** one of that exercise's variations, or of its own.
      - Moving keeps every id. Merging moves the variants; where both variations have the same isolated scheme, the two variants become one with both histories and the **kept variation's target**. How-to notes are joined and extra muscle groups added.
      - Merging needs the same tracking and load type, and is refused when one superset uses both variations with the same scheme.
      - The variation takes the new exercise's muscle groups. When it would lose some, the dialog offers **Keep counting toward …** (off by default), which adds them as extras.
      - An exercise's last variation takes the exercise with it: the exercise is removed. Old names become aliases, and it can't be undone either.
20. **Search** everything from one box, on its own page, opened from the dock or More ("/" jumps to it). Results are exercises, routines and workouts. Matching ignores case, and every word typed must be found somewhere in the item ("incline curl" finds Curl · Incline bench).
    - **Exercises:** name, aliases, and variation names and how-to notes. Matching variations are listed under their exercise. Archived ones are included and marked.
    - **Routines:** name, notes, group name, and the exercises and variations in them, including superset names and members.
    - **Workouts** (finished only): routine name ("Empty workout" without one), workout and entry notes, and the exercises and variations logged (never skipped or swapped-out ones). Newest first, 20 at a time.
    - A result found through its contents says why ("Includes Curl · Incline bench"). Muscle group names and dates aren't searched, and there are no filters or editing from results.

21. **Share** a routine, an exercise (with its variations and variants) or a finished workout as a **share file** (#202). The recipient imports a **copy** on the Import tab; nothing stays linked.
    - **Share…** is on a routine (row menu and editor header), an exercise page and a finished workout. The dialog shows what is shared, a **Leave out weights** switch, and **Text** (default: **Copy text**) or **File** (**Download file**). On a phone, Share… opens the system share sheet.
    - **Copy text** is a readable message ending in one `pp-share:v2:<base64url of the gzipped share JSON>` line (`pp-share:v1:` lines and version 1 files still import). The readable lines are for people only; the Import tab reads only that line, in the browser, and sends the JSON to `POST /v1/shares/preview`.
    - **Share file:** JSON (`format: plate-pusher-share`, `version: 1`) with names instead of ids, and no ids, usernames, history, PRs, aliases, archived rows or routine group. Routine: its items and what they use. Exercise: its non-archived variations with isolated variants. Workout: done entries only (swaps shared as the substitute), with the date but not the times. With weights left out, every weight is null.
    - **Share review** reuses import review: exercise names (exact / alias / similar, answered before import), variations (same name ignoring case, else created, changeable), muscle groups (matched by name or answered), variants (a variant the recipient already has **keeps their own target**; with no weights each new variant asks for one), and the routine's name and group.
    - A shared **workout** is read-only ("Shared workout · not in your history") and is never written to the history, PRs, streaks or goals. **Save as routine** uses the logged working weights as targets.
    - Import is one transaction, stored as an import with format `share`, listed in Settings → Data and undoable (the created routine is deleted even if edited).
    - **All exercises** (kind `library`, from Settings → Export, use case 17): every non-archived exercise with its non-archived variations and isolated variants, no supersets.
    - **Choose what to import** (exercise and library shares): review lists every exercise and variation with a checkbox, all checked. Unchecked variations are left out (`skip_variations`); an exercise with none checked is left out entirely and asks nothing. A kept variation of a matched exercise is added to it on its own, without the file's other variations.
    - Limits: 1 MB share (also after decompressing), 200 exercises, 500 variants (1000 and 5000 for a library share). Sharing a single superset is not in v1.

22. **Navigation** (2.0.0): there is no sidebar.
    - **Desktop and tablet (768px and up):** a floating dock at the bottom with **Today, Routines, Exercises, History, Search, Analytics, Import** and an avatar button whose menu holds the name and @username, **Settings**, **Admin** (admins only) and **Sign out**. The dock has no Start or Resume button.
    - **Phone:** a bottom tab bar with **Today, Routines, Start/Resume** (centre), **History, More**. **More** is a screen listing Exercises, Search, Analytics, Import, Settings and Admin (admins only), with Sign out in its own box below.
    - The centre button reads **Resume** and opens the workout in progress, or reads **Start** and opens the **Start a workout** sheet: the same grouped list as Today (use case 18) with Start Empty Workout.
    - The workout screen and finish summary stay full-screen, with no dock or tab bar.
23. **Keyboard shortcuts** (2.7.0, as in Penny Pincher): `g t` Today, `g r` Routines, `g e` Exercises, `g h` History, `g a` Analytics, `g i` Import, `g ,` or ⌘/Ctrl+, Settings, `/` or `g s` Search, `n` new routine, `?` the list, ⌘/Ctrl+K command palette, ⌘/Ctrl+Enter save the open dialog, Esc close. Single keys are ignored while typing, behind a dialog, and when turned off in Settings. Not on the full-screen workout page.

## 7. Scope

**In v1:** everything in section 6; a responsive web app; online-only; Dockerized backend on the Mac mini over Tailscale.

**Out of v1 (do not build):**
- Native iOS (or other mobile) app
- Calendar scheduling or reminders ("Legs on Monday")
- Distance, pace, heart rate, wearables or Apple Health sync. (Cardio is a muscle group, and cardio exercises use `duration` tracking; nothing more.)
- Rest timers
- Kilograms and unit switching
- Recording body weight or body measurements
- Automatic progression rules (e.g. "+5 lb when all reps hit")
- Updating a routine from a workout's deviations
- Sharing directly between accounts, share links, social features, coaching, exercise media or instructions beyond the user's own how-to notes
- Offline mode (planned later: cache the workout in progress and sync)
- Account management beyond adding users, resetting passwords and signing out sessions; MFA

## 8. Non-functional requirements

- **Phone-friendly logging, desktop-first everything else.** The workout screen works one-handed on a phone: large targets (at least 48px for set controls), no hover-only actions, numeric keyboards for numbers, and the screen kept awake during a workout where the browser supports it (Wake Lock API, unless turned off in Settings). Planning, history and analytics are designed for a laptop and still stack sensibly at phone width.
- **Logging is fast and never loses a set.** Each set is saved immediately; a failed save is shown on that set with a retry, never silently dropped.
- HTTPS only, on the app's own tailnet hostname and certificate, with HSTS (§10).
- Token verification on every API request; all data access scoped by `user_id`.
- Passwords are stored only as argon2id hashes and never logged. Expose `/healthz`.
- Nightly local backups of the SQLite database (§10). Restore must be tested.
- Secrets in environment files, never committed.
- Logs never contain passwords, tokens or workout contents (including import and export file contents).
- Security hardening before first deployment, following Penny Pincher's `docs/security.md`: security headers and CSP at the proxy, body size caps, rate limits, least-privilege containers, dependency and image scanning in CI.
- Performance is not a concern at this scale; favor simplicity.

## 9. Rules for agents

- Do not add features outside section 6. Propose scope changes instead of implementing them.
- Keep the OpenAPI spec, backend and web consistent; update the spec first.
- Weights are integer hundredths of a pound and durations integer seconds everywhere, including in clients, imports and exports. Never floats.
- Never write to logged sets from variant, variation, routine, exercise or muscle-group changes. The one exception is `logged_sets.variant_id` when two variations merge (§6, use case 19).
- Every schema change is a new migration. Never edit an applied migration.
- Do not hard-code personal data (names, real weights, real workout history) in code, seeds or tests; use generic fixtures.
- When requirements are ambiguous, ask rather than guess, then record the answer here.
- A change that adds, removes or weakens a security measure updates `docs/security.md` in the same change.

### Testing and milestones

- **Every PR** runs the fast checks: backend `go vet` and `go test`, web lint, type check and Vitest, spec lint, and generated-code freshness. **The whole PR check must finish in under 2 minutes.** If it creeps past that, move the slow tests to the milestone gate instead of letting PR checks slow down.
- **Every milestone ends with a testing gate:** the Playwright suite for that milestone (and every earlier one) on the Docker stack, plus the manual checklist in `e2e/AGENTS.md`. **A milestone is not done until its gate passes, and work on the next milestone does not start before then.**
- Each milestone's acceptance tests are written in that milestone, mapped in the gate table in `e2e/AGENTS.md`.

### Milestones

| Milestone | Delivers | Use cases |
|---|---|---|
| **M0 · Foundation** | Monorepo, Docker Compose, CI, migrations runner, auth (users, sessions, `api user` CLI), sign-in and change-password screens, app shell with the profile menu, Forge theme tokens | 1 (sign-in parts) |
| **M1 · Library & plans** | Muscle groups (deprecate), exercises with how-to notes, variations, variants (straight and drop), supersets, routine groups and routines (dates, duplicate, the variation-then-scheme picker), first sign-in split choice, settings (goal, accent, logging, muscle groups, devices), the exercise page's variant list | 2, 3, 4, 5, 14, 15, 16 (list and targets), 18 (without stats) |
| **M2 · Logging** | Workouts, sets, drop sets, supersets in rounds, deviations, empty workouts, target prompts, resume, history | 6, 7, 8, 9, 10, 18 |
| **M3 · Analytics** | Reps and volume, progression per variant and per exercise, PRs, muscle-group volume, frequency and streaks | 11, 16 (trends) |
| **M4 · Import, export & admin** | Markdown table and spreadsheet (.xlsx, .csv) import with similar-name review, aliases and undo; CSV and JSON export; admin panel; merging exercises and per-variation notes and muscle groups | 12, 13, 15 (export), 17, 19 |
| **M5 · Hardening & deploy** | Security hardening, nightly backups, deploy behind the Mac mini's host proxy on the app's own tailnet hostname, restore test | §8 |
| **M6 · Navigation (2.0.0)** | Floating dock and phone tab bar in place of the sidebar, More screen, Start sheet, the redrawn Today, version 2.0.0 | 18, 22 |
| **M7 · Exercise groups** | Exercises as group titles (unnamed single variation, display names), tracking, load and notes per variation, several equal muscle groups per exercise plus variation extras, full muscle-group credit, per-variation 1RM and PRs, the data migration (§10) | 2, 4, 11, 12, 16, 19, 20 |

## 10. Decisions and open decisions

### Decided

- **Name: Plate Pusher** (decided 2026-11-26). Use it for the repo, page titles, the Compose project and the tailnet service name (`svc:plate-pusher`).
- **Auth: same as Penny Pincher** (decided 2026-11-26). Copy its design, not a variation of it:
  - Username and password; **argon2id** (`golang.org/x/crypto/argon2`, pure Go), minimum 12 characters (`400 weak_password`), concurrent hashing capped.
  - `POST /v1/auth/login` returns an opaque 256-bit token; only its SHA-256 is stored in `sessions`. Clients send it as a bearer token. Sessions last at most **30 days from sign-in** (`401 session_expired`) and are revoked on sign-out, password change or reset, or from Settings → Signed-in devices.
  - Login protection: rate limited per IP and per username, 15-minute lock-out after 10 failures in a row, one generic `401 invalid_credentials`, constant-time comparison, a dummy hash for unknown usernames.
  - First admin via `api user add --role admin`; `api user set-password` resets from the command line.
  - **Tailscale is the network layer only.** The API never trusts `Tailscale-User-*` headers; Funnel stays off.
  - MFA, idle sign-out, email and self-service reset are out of v1.
- **SQLite** (decided 2026-11-26): WAL mode, `modernc.org/sqlite` (pure Go, no CGO), per-connection pragmas in the DSN (`foreign_keys(1)`, `busy_timeout(5000)`, `synchronous(NORMAL)`, `journal_mode(WAL)`), `_txlock=immediate` so a transaction that reads then writes can't fail on a concurrent write (2.7.0), a small in-house migration runner on `embed.FS` that runs on API startup and as a `migrate` subcommand (same as Penny Pincher). Keep SQL plain so a later move to Postgres stays possible.
- **Web UI: shadcn/ui** on Tailwind CSS v4, `new-york` style, components owned in `web/src/components/ui/` (same as Penny Pincher).
- **Visual design: "Forge"** (decided 2026-11-26), per the design canvas (§1): a near-black, blue-tinted dark theme; **orange is the action colour** (main buttons, Done, progress, streaks, PRs) and **blue is information** (targets, the target prompt, charts, links, focus rings). Headings Space Grotesk, body Inter, shorthand and numbers in code JetBrains Mono. Tokens are in `web/AGENTS.md`. **Dark only:** there is no light theme and no theme setting (decided 2026-11-26).
- **Navigation** (decided 2026-12-15, 2.0.0, replacing the sidebar of 2026-11-26): a floating dock on desktop and a bottom tab bar on phones, as in Penny Pincher's redesign (§6, use case 22). Search is in the dock and on More. **Settings and Admin live in the avatar menu** (desktop) and on More (phone); since 2.7.0 Admin is a Settings tab. The desktop dock has no Start or Resume button; desktop starts and resumes from Today.
- **Accent colour** (decided 2026-11-26): Orange (default), Blue, Green, Red or a custom hex, saved **per device in localStorage**. It drives `--primary` and `--chart-1`; button text switches to black or white for contrast. Red moves destructive actions to an outlined style, and Blue moves the info colour to teal, so roles stay distinct.
- **Drag and drop** (decided 2026-12-22): every list whose order matters reorders by a drag handle, with a mouse, by touch or from the keyboard (Space, arrows, Space; Esc puts it back): routine groups, routines, routine items, superset members, workout entries, variations, muscle groups and the merge dialog. Each row's ⋯ menu also has Move to top, Move up, Move down and Move to bottom, so dragging is never required (WCAG 2.2, 2.5.7). It uses `@dnd-kit/core` and `@dnd-kit/sortable`, because native HTML drag doesn't work by touch. Drop-set steps and logged sets don't drag. The design canvas still shows arrows; this wins.
- **Charts are hand-built** React/SVG components on the design tokens, no charting library (same as Penny Pincher). Revisit only if line charts prove painful, and record the change here.
- **Plan vs log** (decided 2026-11-26): one variant per exercise, variation, context, style and scheme, each with its own target load; logs never change retroactively (§5).
- **Variations** (decided 2026-11-26): each exercise has variations, each holding any number of straight and drop variants with their own targets and history. They apply everywhere a variant is chosen, including superset members. Choosing an exercise asks for the variation first (skipped when there is only one), then the scheme.
- **Exercises are group titles** (decided 2026-12-17, M7, replacing the "Standard" default variation): with one variation an exercise works exactly like a plain exercise (its variation is unnamed and never shown). With two or more, the exercise name is the title of a group of equal variations (Bicep Curl → Neutral Grip Dumbbell, Neutral Grip Rope, Wide-Grip Barbell, Seated), all named, none the default. Tracking type, load type and how-to notes are **per variation**; muscle groups are on the exercise, and a variation can add more. Estimated 1RM and PRs are per variation, never combined across variations (§5, use cases 11 and 16).
  - **Migration** (one new migration; logged sets are never touched): each exercise's tracking, load and notes are copied to its variations (a variation's own notes follow the exercise's); an exercise's only variation named "Standard" loses its name, and any other "Standard" keeps it; `is_primary` is dropped from both muscle-group tables; a variation's own groups that its exercise lacks stay as extras, and the rest are dropped as duplicates. Then the exercise's tracking, load and notes columns are removed.
- **Drop sets can be planned** (decided 2026-11-26): a routine item is an exercise as straight sets ("3 × 10 @ Y") or as a drop set ("10 @ Z → 8 @ A → 6 @ B"). Each style is its own variant, with its own shared target load and update prompt. Superset members can be drop sets too.
- **Drop steps have no direction rule** (decided 2026-11-26, replacing "weight never goes up"): at least two steps; weight and reps may each rise, fall or stay the same.
- **Supersets** (decided 2026-11-26): any two or more members, including the same exercise twice with different variations or variants.
- **Muscle groups** (decided 2026-12-17, M7, replacing primary/secondary of 2026-11-26 and variation-own primaries of 2026-12-02): an exercise has one or more equal muscle groups, and a variation can add more (never remove). A set gives **full credit** to every effective group for volume and streaks, so per-group totals can exceed the overall total. Cardio is a seeded group. Groups in use are deprecated, not deleted.
- **Routine dates** (decided 2026-11-26): `created_at` and `updated_at`; `updated_at` changes only when items are added, removed or reordered.
- **Most overdue first** (decided 2026-12-15, replacing "your order with one Suggested"): Today and the Start sheet show one routine per group, most overdue first (§6, use case 18). The Routines page keeps your order and its Suggested badge (the most overdue routine overall).
- **Export** (decided 2026-11-26): CSV workout log in the import template's columns, plus a JSON full backup; both in M4.
- **Import similar names and aliases** (decided 2026-11-26): similar names are a review question; "Same exercise" saves an alias (§6, use case 12).
- **Split chosen at first sign-in** (decided 2026-11-26): nothing is seeded by default; the person picks a split (§6, use case 14) and gets an empty routine group for each day of it.
- **Routine groups** (decided 2026-11-26): routines live in optional groups (a folder per split day, holding several routines such as Legs A · Heavy and Legs B · Volume). Groups, not versions: each routine stays separate and is started directly.
- **Streaks are weekly** (decided 2026-11-26): a weekly-goal streak and per-muscle-group weekly streaks, since a muscle group is trained once or twice a week and many people train three days a week. No daily streak.
- **Hosting on the Mac mini** (decided 2026-11-26):
  - A **shared reverse proxy on the host** (planned for all of the Mac mini's apps) fronts this app. The app's Compose stack runs no proxy of its own; the web and API containers listen only on `127.0.0.1` ports.
  - The app gets **its own tailnet hostname and certificate**, separate from Penny Pincher's. Note that `tailscale cert` only issues a certificate for the machine's own name, so a second name needs one of:
    - **Tailscale Services** (preferred): `tailscale serve --service=svc:<app> --https=443 127.0.0.1:<port>` gives the app `<app>.<tailnet>.ts.net` with a certificate Tailscale provisions. It needs Tailscale 1.86 or later, a tag-based identity on the Mac mini, and admin approval of the service host.
    - A **Tailscale sidecar** container in the app's Compose stack, which joins the tailnet as its own device with its own name and certificate.
  - The host proxy still adds the security headers and CSP (§8). How it sits with Tailscale's TLS (behind it, or receiving the TLS) is settled with a short spike at the start of M5 and recorded here.
  - **Update (decided 2026-12-04): until the mini is on Tailscale, the host proxy is a path-based edge on the home LAN.** The app is served at `https://macmini/plate-pusher/`, next to Penny Pincher at `/penny-pincher/`. The edge (Caddy, `/opt/stacks/edge`, outside this repo) terminates TLS with its internal CA, strips the path, and imports `deploy/plate-pusher.caddy` on a loopback site. The web app builds for a sub-path from `BASE_PATH`, and `docker-compose.prod.yml` keeps the database and `.env` on the encrypted `/srv`. Accepted: one origin shared with Penny Pincher, and per-IP rate limits seeing one address for the whole home network. The tailnet hostname above remains the target, and it removes both trade-offs. Why each change was needed: `docs/shared-host.md`.
- **Backups are light** (decided 2026-11-26, updated 2026-12-14):
  - Backups stay a folder on the Mac mini (`BACKUP_DIR`). No encryption, no S3 or cloud bucket.
  - The API takes a nightly `VACUUM INTO` snapshot at 03:00 UTC and keeps the 14 newest.
  - **Back up now** (decided 2026-12-14, #178/#179): admins start a backup from Settings → Backups and watch live progress over Server-Sent Events. One backup runs at a time. Manual snapshots are named `plate-pusher-<UTC time>-manual.db` and count toward the 14 newest.
  - **Copying off the Mac mini:** the API learns the folder's host path from `BACKUP_HOST_DIR` and an SSH host name from `BACKUP_SSH_HOST` (e.g. `macmini`), and shows `scp <host>:<path> .` for each snapshot. Optional `BACKUP_GROUP_GID` makes the folder `0750` and its files `0640`, owned by a group holding only the owner's SSH user, so `scp` works without `sudo` (trade-off in `docs/security.md`). Copying the folder elsewhere stays a host task, documented in `docs/backups.md`.
  - `api backup now` and `scripts/restore.sh` still work. Restore (stop the API, swap in a snapshot, start) stays a command on the Mac mini and is tested in M5. The admin panel's Status shows the last backup's time and size.
  - Earlier state, built in M5 (2026-12-03): snapshots at 03:00 UTC (and at start when the newest is over a day old) into `BACKUP_DIR` (`/backups`, a host folder named by `BACKUP_HOST_DIR` on the server), named by UTC time; `api backup now` takes one by hand; Status reports `backups_enabled` and the newest snapshot. There were no backup controls in the app.
- **Settings sections** (decided 2026-12-14, #184): Settings follows Penny Pincher's redesign (#247 there): a section menu beside the section on desktop, and on a phone a grouped list that opens each section on its own screen. Sections are Account, Preferences, Muscle groups, Data, and, for admins only, Backups under "Server · admins only". Per-device preferences carry a "This device" tag. Design: the settings canvas "Plate Pusher — settings redesign" (https://claude.ai/artifact/ELdkpKhxPaXdauUDtN1J78). Still dark only, with no theme setting (§6, use case 15).
- **Settings parity with Penny Pincher** (decided 2026-12-22, 2.7.0, replacing the section menu of #184): tabs on desktop, an icon list on phones, Admin inside Settings, an editable display name, a Server section, keyboard shortcuts and Delete all data. Not copied: Penny Pincher's Save button on Preferences (ours saves as you change it) and its transaction-row keys.
- **Superset variants are separate** from isolated variants, and get the same update prompt (decided 2026-11-26).
- **Variants by scheme** (decided 2026-11-26): each rep scheme of an exercise (3 × 14, 4 × 10, …) is its own variant with its own target load and trend, and the exercise page shows them all (use case 16). Logged sets belong to the variant they were done as.
- **Load types** (decided 2026-11-26; per variation since 2026-12-17): `weighted`, `bodyweight` (added weight) and `assisted` (assistance weight, less is better); weights are never negative; body weight is never recorded.
- **Import format** (decided 2026-11-26, from the owner's notes): the same columns whether the file is a **Markdown table** (`.md`) or a **spreadsheet** (`.xlsx` or `.csv`, first sheet).
  - Required columns **Name · Amount · Weight** (header names case-insensitive). Optional columns **Date**, **Routine** and **Notes**.
  - **Workouts:** rows with the same Date (and Routine) are one workout, in row order. Without a Date column, the whole file is one workout and the review screen asks for its date (and optional routine name). In a Markdown file, a heading line with a date (`# 2025-03-14 Pull`) may also start each workout instead of a Date column. Dates are `YYYY-MM-DD` or `M/D/YYYY`.
  - The downloadable template is a spreadsheet with these six columns and two example rows.
  - **Supersets** (decided 2026-12-02): a ` + ` in the Name (outside brackets) makes the row a superset, one member per part ("Bicep Curl + Tricep Pushdown"). So does the whole word `Superset` between two names ("Iron Crosses Superset Pushups"), in any case. Amount and Weight then hold one value per member separated by ` ; ` ("3x12 ; 3x10", "30 ; 60"), or a single value that applies to every member. Inside one member's Weight, `+` still adds up (`25 + bar(25)`).
  - **Name:** trimmed, with a trailing `:` dropped. Text in `( )` or `[ ]` becomes an entry note ("Reverse grip lat pull downs (go wide)" → note "go wide"; "Bench dumbbell rows [Each Hand]" → note "Each Hand"). The rest goes through exact, alias and similar-name matching, and review can map it to an existing exercise **and a variation** (e.g. "Wide grip lat pull down" → Lat Pulldown · Wide grip).
  - **Amount:** `SxR` (two numbers) is S sets of R reps. Three or more numbers are the reps of each set (`15x12x12` is three sets of 15, 12, 12). `Sx60s` is S sets of 60 seconds. `12>10>8` is one drop set. A count may be **failure** (see **To failure** below). Text in `( )` becomes an entry note (`3x12 (Slow)`).
  - **Weight:** a number, with optional `lb`/`lbs`/`pound(s)`. `A + B` and `A + bar(B)` add up (`25 + bar(25)` = 50). A bare `Bar` counts 0 (`Bar + 5LBS` = 5; decided 2026-12-02). `BW` and `BW + 25` are bodyweight. `N pound assist` (or `assist N`) is an assistance weight of N, and marks the variation as `assisted` (a new exercise's variation is created that way; a match to a non-assisted variation is flagged in review). One weight applies to every set; `85/75/65` gives each set its own; `40>30>20` gives each drop step its own. A blank weight is BW on a bodyweight exercise and a problem row otherwise.
  - Anything else is a problem row showing the raw line, which can be fixed in review (decided 2026-12-02; §6, use case 12): the edited cells are read again with the same grammar (pasted text keeps its drop rule), the row keeps its line and raw text and is marked edited.
  - **To failure** (decided 2026-12-14): `F`, `Failure`, `AMRAP` or `Max`, ignoring case, stands for a count; `8F` (or `8 AMRAP`) is 8 reps reached to failure. `3xF` is three sets to failure, `3x8F` three of them at 8, `12x10xF` three sets, the last to failure, `12>10>F` a drop, `3xFs` and `3x45sF` timed holds without and with the seconds. A bare `3xF` says neither reps nor time, so it follows the matched exercise's tracking (a new exercise is `weight_reps` unless its other rows are timed). A mixed row takes its scheme from its first set. Exports write `F`. Text in `( )` stays a note, so `3x12 (to failure)` is still 3 × 12.
  - **Pasted text** (decided 2026-12-02): the Import tab also takes text pasted into a box, such as a table copied from Apple Notes (cells separated by tabs) or a Markdown pipe table, with the same columns and grammar. It is stored as a `markdown` import named "Pasted text". Differences from a file:
    - A line outside a table is a **title**. A full date in it dates the rows below, like a dated Markdown heading. A date with **no year** (`Shoulder/Chest Hybrid 3/12`) isn't resolved: the paste is one workout, and review asks for the date, prefilled with that month and day in the current year, and the routine, prefilled with the rest of the title.
    - An Amount of **three or more `x`-separated numbers** (`15x12x10`) is **one drop set** (15 → 12 → 10). Files keep the per-set meaning, so the CSV export still round-trips.
- **Assisted variations** (decided 2026-11-26): for `assisted` variations lower is better everywhere. The working weight is the **least** assistance across the entry's sets; target prompts compare that; PRs are "least assistance" and "most reps at an assistance"; progression charts plot assistance with "lower is better" labelled; no estimated 1RM; no volume.
- **Tracking detail** (decided 2026-11-26): every set is stored; shorthand expands into sets; a drop set is one set with several segments.
- **Exercise types in v1** (decided 2026-11-26): `weight_reps` (with load `weighted`, `bodyweight` or `assisted`) and `duration` (sets × time). Nothing else.
- **History checks before M2** (decided 2026-11-28): M1 has no log tables, so the "has logged sets" checks (exercises, variations, variants, supersets; `load` locking) live in one store helper that answers "no history" until M2 adds `workouts`, `logged_sets` and `set_segments` and gives it a real body (plus the trigger safety net). The M1 endpoints already return the `409 *_has_history` and `409 load_locked` codes. The "archive one with history" gate item moves to M2. Done in M2 (migration 0003): a row has history once any workout uses it (a logged set, a workout entry, or a swapped entry's planned variant), so a variant only planned in a skipped entry is also archived rather than deleted.
- **Target-load history** (decided 2026-11-28, M3): targets are still overwritten in place on the variant, and every value is also appended to `variant_targets` (migration 0004, backfilled with each variant's target at its creation). A progression point shows the target in effect when that workout started.
- **Sets to failure** (decided 2026-12-14): the count reached is **optional**. A counted failure set behaves like any other. An uncounted one adds a set but no reps or volume, no estimated 1RM and no most-reps PR; it still counts for the heaviest-weight PR, the working weight, streaks and target prompts. A timed failure variant has no target duration, so it never prompts about time.
- **Estimated 1RM rounding** (decided 2026-11-28, M3): integer hundredths of a pound, `weight × (30 + reps) / 30` with integer division (truncated); only 1–12 reps, weight above 0, never assisted. On bodyweight exercises it uses the added weight.
- **Analytics and the current week** (decided 2026-11-28, M3): the server has no local date, so endpoints about "this week" take the client's local `today`.
- **Milestone delivery** (decided 2026-11-28): each milestone is built on its own branch (`m1-library`, …) from `master`, with one sub-PR per issue merged into it, then one PR into `master` once the milestone's gate passes.
- **Merging exercises** (decided 2026-12-02, added to M4): select 2–3 exercises and merge them into a new one; each source's variations move over (ids unchanged) with names prefixed by the source's name, editable before confirming; source names become aliases; the sources are deleted; it can't be undone. An import that created a merged-away exercise can still be undone: the exercise is already gone, and its moved variations and variants keep their usual history checks (§6, use case 19).
- **Moving and merging variations** (decided 2026-12-21): one variation at a time, within an exercise or into another (§6, use case 19). Same-scheme variants combine and keep the destination's target; the merged variant's target history is dropped. Muscle groups follow the new exercise unless the person keeps the old ones.
- **Editing parsed rows in review** (decided 2026-12-14, #172): Penny Pincher's review tools, for one or many rows (§6, use case 12): an edit dialog, filters and selection, skip and restore, revert to file, and one-step-per-action undo and redo. Rows stay in the import's stored payload and are named by line number; there is no server-side paging or filtering (a file has at most 5,000 rows).
- **Per-variation notes and muscle groups** (decided 2026-12-02, replaced 2026-12-17 by **Exercises are group titles** and **Muscle groups** above): notes now live only on variations, and a variation's groups are additive extras with no primary.
- **Rate-limit overrides are test-only** (decided 2026-12-03, M5): the API applies `RATE_LIMIT_*` only when `APP_TEST_MODE=1` (the e2e stack and the local demo script), so production always runs the default limits. The root Compose file and `.env.example` don't offer them.

- **Sharing** (decided 2026-12-15, #202): portable copies only. A share is a JSON file or a `pp-share:v2:` text line (version 2 since M7; version 1 still imports) (gzip + base64url, built and read in the browser); no account-to-account sending and no server-side share links. Matching reuses `store.MatchNames`. Shared workouts are read-only previews and never enter the recipient's history. Weights are included unless the sender leaves them out.
- **Exporting all exercises** (decided 2026-12-21): Settings → Export downloads a share file of kind `library` (every exercise, its variations, notes and targets). Importing it reuses share review, where variations and whole exercises can be unchecked; variants the recipient already has keep their own target.

### Open (deferred to the design phase)

Don't build or decide these until the design phase settles them; stop and ask if a task needs one.

- **Tailscale and proxy wiring.** No Tailscale setup exists yet. Tailscale Services or a sidecar, and how the host proxy sits with Tailscale's TLS, are decided during design and before M5.
