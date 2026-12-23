<div align="center">

<img src="web/public/icon.svg" width="88" alt="">

# Plate Pusher

**Plan your lifts. Log every set. Watch the numbers climb.**

A self-hosted workout planner and tracker: fast on your phone at the gym, detailed on your laptop at home.

[Features](#features) · [Try it](#try-it-in-one-command) · [Self-host](#self-host-it) · [Docs](#documentation)

<img src="docs/images/hero.webp" alt="The Today screen on a desktop, showing a completed week and an 8-week streak, with a workout being logged on a phone in front of it">

</div>

## Why

Plate Pusher replaces workouts kept in a notes app, where a new weight has to be edited into every workout that uses the exercise, supersets have no structure, and nothing ever adds up to a trend.

Its answer is to keep **the plan** (what you intend to lift) apart from **the log** (what you actually lifted):

- **Change a target once.** Every routine that uses that lift shows the new weight.
- **History stays put.** Changing a plan never rewrites a set you logged.
- **Each way of doing a lift stands alone.** 3 × 14 and 4 × 10 curls, incline curls and curls inside a superset each keep their own weight and trend.

## Features

### Log a workout with one thumb

Start a routine and every set is already filled in. Tap **Done**, or adjust the weight first. Each set saves as you log it, so you can reload or switch devices and carry on.

<table>
  <tr>
    <td width="25%"><img src="docs/images/phone-workout.webp" alt="Logging Incline Bench Press: one set done, two prefilled sets with weight controls and Done buttons"></td>
    <td width="25%"><img src="docs/images/phone-drop.webp" alt="A drop set of Lateral Raises with three weight steps"></td>
    <td width="25%"><img src="docs/images/phone-superset.webp" alt="Round 1 of 3 of a superset of Incline Curls and Tricep Pushdowns"></td>
    <td width="25%"><img src="docs/images/phone-summary.webp" alt="The finish summary with totals, two new personal records and a target to review"></td>
  </tr>
  <tr>
    <td align="center"><b>One-tap sets</b><br>with last time's numbers</td>
    <td align="center"><b>Drop sets</b><br>planned or on the fly</td>
    <td align="center"><b>Supersets</b><br>logged round by round</td>
    <td align="center"><b>Finish summary</b><br>with new PRs</td>
  </tr>
</table>

- **Type it in shorthand:** `3x10 @135`, `3x60s`, `10@135 > 8@115 > 6@95`, or `3xF @135` for sets to failure.
- **Change the plan mid-workout:** skip, swap, reorder or add exercises, or start with an empty workout.
- **Lifted something different?** The app asks whether to update your target. What you logged is kept either way.

### Build routines by dragging

Group routines by training day, then drag exercises in from your library. Mix straight sets, drop sets, timed holds and supersets, with bodyweight and assisted lifts handled properly.

<img src="docs/images/routine-editor.webp" alt="The routine editor: Push B Volume with straight sets, a drop set and a superset, beside the exercise library">

### See every lift progress

Each lift has its own chart of working weight, target and estimated one-rep max, above every set you have done.

<img src="docs/images/progression.webp" alt="Bench Press 4 by 8 progression: working weight, target and estimated 1RM rising from October to December, with set history below">

### Know where your training stands

Weekly volume and reps, volume by muscle group, personal records, and streaks counted in weeks, so rest days never break one.

<img src="docs/images/analytics.webp" alt="Analytics: an 8-week goal streak, weekly volume and reps charts, workouts per week and volume by muscle group">

### Bring your old workouts with you

Paste a table from your notes, or upload Markdown, `.xlsx` or `.csv`. Plate Pusher spots misspelled exercise names, flags rows it can't read and lets you fix them before anything is saved. Any import can be undone.

<img src="docs/images/import-review.webp" alt="Import review asking whether a misspelled Bench Press is the same exercise, with the new exercises it found below">

### And the rest

- **Share** a routine, exercise or workout as text or a file. The other person gets their own copy.
- **Export** your log as CSV, or everything as JSON.
- **Search** exercises, routines and workouts from one box.
- **Work from the keyboard**, with single-key shortcuts and a ⌘K / Ctrl+K command palette.
- **Host several people**, each with private data, managed from an admin panel.
- **Back up nightly**, or on demand from Settings.

Weights are in pounds, and the app needs a connection to your server; there is no offline mode yet.

## Try it in one command

With Go, Node 24 and `curl` installed:

```bash
scripts/web.sh
```

Open http://localhost:5173 and sign in as `demo` / `demo-password-123` (made up, local only). The account comes with about eight weeks of sample workouts. More in [docs/demo-data.md](docs/demo-data.md).

## Self-host it

With Docker, start the app:

```bash
docker compose up -d --build
```

Create your account (there is no public sign-up):

```bash
docker compose exec api /api user add --username <you> --role admin
```

Then open http://127.0.0.1:8180 and sign in. It listens on this machine only. To reach it from your phone, follow [docs/deploy.md](docs/deploy.md); it is designed for a private network such as Tailscale, not the open internet.

## How it's built

| Part | Built with |
|---|---|
| Web app | React, TypeScript, Vite, Tailwind CSS v4, shadcn/ui |
| API | Go, described by an [OpenAPI spec](api/openapi.yaml) that both sides generate code from |
| Data | One SQLite file |
| Tests | Go tests, Vitest, and Playwright on the full Docker stack |

## Documentation

| Guide | What it covers |
|---|---|
| [Running locally](docs/running-locally.md) | The demo script, Docker Compose and native development |
| [Demo data](docs/demo-data.md) | The sample account, and opening it from your phone |
| [First admin](docs/first-admin.md) | Creating accounts and resetting passwords |
| [Deploying](docs/deploy.md) | Installing and upgrading on a server |
| [Backups](docs/backups.md) | Nightly snapshots and restoring one |
| [Security](docs/security.md) | Every security measure |
| [Development](docs/development.md) | Repo layout, checks and code generation |
| [AGENTS.md](AGENTS.md) | Requirements, scope and decisions |

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You can use, change and share Plate Pusher for any noncommercial purpose, such as running it for yourself. Commercial use isn't allowed.

Required Notice: Copyright liljimmyk99 (https://github.com/liljimmyk99/Plate-Pusher)
