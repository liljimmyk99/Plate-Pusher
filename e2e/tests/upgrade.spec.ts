/**
 * M7 gate: a 2.0.0 database upgrades (migration 0012) and every past workout
 * still shows. fixtures/database-2.0.0.sql is a generic database made by the
 * real v2.0.0 API (schema at migration 0011): exercises with primary and
 * secondary groups, exercise-level load, tracking and notes, "Standard"
 * variations, a variation with its own notes and groups, straight, drop,
 * bodyweight, assisted, timed, to-failure and superset sets, and an empty
 * workout. Its password hash is blanked and its sessions removed.
 *
 * Like restore.spec.ts this swaps the stack's whole database (with
 * scripts/restore.sh, so the API migrates it on start), so it only relies on
 * the account in the fixture; every other spec makes its own accounts.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { expect, heading, openVariationRow, signIn, test } from "../support/fixtures";
import { Api, composeWithInput, newPassword } from "../support/stack";

const E2E_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const RESTORE = join(E2E_DIR, "..", "scripts", "restore.sh");
const FIXTURE = join(E2E_DIR, "fixtures", "database-2.0.0.sql");
const USERNAME = "legacy-lifter";

test("a 2.0.0 database upgrades and every past workout still shows", async ({ page }, info) => {
  test.setTimeout(120_000);
  const file = info.outputPath("plate-pusher-2.0.0.db");
  const db = new DatabaseSync(file);
  db.exec(readFileSync(FIXTURE, "utf8"));
  expect(db.prepare("SELECT max(version) AS v FROM schema_migrations").get()).toEqual({ v: "0011_share_imports" });
  // What was logged, per workout: its date and its segments as "weight/reps/seconds/failure", sorted.
  const before = db
    .prepare(
      `SELECT w.date, group_concat(s.weight || '/' || ifnull(s.reps, '') || '/' || ifnull(s.seconds, '') || '/' || s.to_failure, ' ') AS segs
       FROM workouts w JOIN workout_entries e ON e.workout_id = w.id JOIN logged_sets l ON l.entry_id = e.id
       JOIN set_segments s ON s.logged_set_id = l.id
       GROUP BY w.id ORDER BY w.date`,
    )
    .all()
    .map((r: any) => ({ date: r.date, segs: r.segs.split(" ").sort().join(" ") }));
  db.close();

  execFileSync(RESTORE, ["--project-dir", E2E_DIR, "--yes", file], { stdio: "pipe" });
  const password = newPassword();
  composeWithInput(`${password}\n`, "exec", "-T", "api", "/api", "user", "set-password", "--username", USERNAME);

  const api = await Api.as({ username: USERNAME, password });
  const workouts = (await api.json("GET", "/v1/workouts?limit=50")).items as { id: string; date: string }[];
  expect(workouts).toHaveLength(before.length);

  // Every logged segment is as it was.
  const after: { date: string; segs: string }[] = [];
  for (const w of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
    const full = await api.json("GET", `/v1/workouts/${w.id}`);
    const segs = full.entries.flatMap((e: any) =>
      e.sets.flatMap((s: any) => s.segments.map((g: any) => `${g.weight}/${g.reps ?? ""}/${g.seconds ?? ""}/${g.to_failure ? 1 : 0}`)),
    );
    after.push({ date: w.date, segs: segs.sort().join(" ") });
  }
  expect(after).toEqual(before);

  // Exercises are group titles now: a lone "Standard" is unnamed, two variations keep their names.
  const exercises = Object.fromEntries((await api.json("GET", "/v1/exercises")).items.map((e: any) => [e.name, e]));
  expect(exercises.Plank.variations).toMatchObject([{ name: null, tracking: "duration", display_name: "Plank" }]);
  expect(exercises["Pull-up"].variations).toMatchObject([{ name: null, load: "assisted", notes: "Full hang" }]);
  expect(exercises["Bench Press"].variations.map((v: any) => v.display_name)).toEqual(["Bench Press · Standard", "Bench Press · Incline"]);
  await api.dispose();

  // Each workout opens in History with every set.
  await signIn(page, { username: USERNAME, password }, "/history");
  await expect(heading(page)).toHaveText("History");
  for (const w of workouts) {
    await page.goto(`/history/${w.id}`);
    const sets = page.getByRole("list", { name: /^(Sets|Rounds) of / });
    await expect(sets.first()).toBeVisible();
  }
  const pushA = workouts.find((w) => w.date === "2026-11-02")!;
  await page.goto(`/history/${pushA.id}`);
  const detail = page.getByRole("article", { name: "Push A" });
  await expect(detail.getByRole("list", { name: "Sets of Bench Press · Standard" })).toContainText("135 × 8");
  await expect(detail.getByRole("list", { name: "Sets of Bench Press · Incline" })).toContainText("95 × 10");
  await expect(detail.getByRole("list", { name: "Sets of Dip" })).toContainText("BW × 10");
  await expect(detail.getByRole("list", { name: /^Rounds of / })).toContainText("Round 1");
  const empty = workouts.find((w) => w.date === "2026-11-13")!;
  await page.goto(`/history/${empty.id}`);
  await expect(page.getByRole("article", { name: "Empty workout" }).getByRole("list", { name: "Sets of Bench Press · Standard" })).toBeVisible();

  // The exercise page shows the moved notes and groups.
  await page.goto(`/exercises/${exercises["Bench Press"].id}`);
  const groups = page.getByRole("list", { name: "Muscle groups", exact: true });
  await expect(groups).toContainText("Chest");
  await expect(groups).toContainText("Shoulders");
  // Incline's own group the exercise lacked is an extra; the exercise's notes come before its own.
  const incline = await openVariationRow(page, "Incline");
  await expect(incline.getByRole("list", { name: "Extra muscle groups for Incline" })).toHaveText("Arms");
  await expect(incline.getByRole("list", { name: "Notes for Incline" }).getByRole("listitem")).toHaveText(["Shoulder blades back", "Bench at 30 degrees"]);
});
