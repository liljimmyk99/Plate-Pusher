/**
 * M4 gate: export (use case 17). The workout log as CSV for a date range
 * re-imports to the same sets, the JSON backup holds every entity, and
 * exporting changes nothing.
 */
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, heading, test } from "../support/fixtures";
import { drop, makeExercise, makeRoutine, makeSuperset, makeVariant, straight } from "../support/library";
import { Api, createAccount } from "../support/stack";
import { loggedWorkout, reps } from "../support/workouts";

/**
 * Creates a Pull routine (straight sets, a drop set and a superset) and three finished workouts of
 * it.
 * @param api - The user's API client.
 * @returns The routine.
 */
async function arrange(api: Api) {
  const row = await makeExercise(api, "Barbell Row", "Back");
  const curl = await makeExercise(api, "Bicep Curl", "Arms");
  const push = await makeExercise(api, "Tricep Pushdown", "Arms");
  const rowV = await makeVariant(api, row.variations[0].id, straight(3, 10, 95));
  const dropV = await makeVariant(api, curl.variations[0].id, drop([12, 40], [10, 30], [8, 20]));
  const sup = await makeSuperset(api, [
    { variationId: curl.variations[0].id, scheme: straight(3, 12, 30) },
    { variationId: push.variations[0].id, scheme: straight(3, 10, 60) },
  ]);
  const routine = await makeRoutine(api, "Pull", [{ variant_id: rowV.id }, { variant_id: dropV.id }, { superset_id: sup.id }]);
  /**
   * Logs one workout of the routine: straight sets and a drop set, with the superset skipped.
   * @param date - The workout's date, YYYY-MM-DD.
   * @param w - The straight sets' weight in pounds; the last set is 10 lb lighter.
   * @returns The finish summary.
   */
  const wk = (date: string, w: number) =>
    loggedWorkout(api, date, routine.id, [
      [reps(w, 10), reps(w, 10), reps(w - 10, 10)], // per-set weights
      [[{ weight: 4000, reps: 12 }, { weight: 3000, reps: 10 }, { weight: 2000, reps: 8 }]], // one drop set
      [],
    ]);
  await wk("2026-01-05", 95);
  await wk("2026-01-12", 100);
  await wk("2026-02-02", 105);
  return { routine };
}

/**
 * Finds the Export section of Settings.
 * @param page - The page showing Settings.
 * @returns A locator for the section.
 */
const section = (page: Page) => page.getByRole("region", { name: "Export", exact: true });

/**
 * Clicks a button in the Export section and reads the file it downloads.
 * @param page - The page showing Settings.
 * @param button - The button's name.
 * @returns The file's text.
 */
async function downloadText(page: Page, button: string): Promise<string> {
  const [download] = await Promise.all([page.waitForEvent("download"), section(page).getByRole("button", { name: button }).click()]);
  return readFileSync((await download.path())!, "utf8");
}

test("the CSV for a date range re-imports to the same sets, and exporting changes nothing", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await arrange(api);
  /**
   * Reads the account's workouts, exercises and routines, to show that nothing changed.
   * @returns The three lists as one JSON string.
   */
  const snapshot = async () => JSON.stringify([await api.json("GET", "/v1/workouts?limit=100"), await api.json("GET", "/v1/exercises"), await api.json("GET", "/v1/routines")]);
  const before = await snapshot();

  await page.goto("/settings/data");
  await expect(section(page).getByTestId("last-csv")).toHaveText("Never exported");
  await section(page).getByLabel("From").fill("2026-01-01");
  await section(page).getByLabel("To").fill("2026-01-31");
  const csv = await downloadText(page, "Download CSV");
  const lines = csv.trim().split("\n");
  expect(lines[0]).toBe("Date,Routine,Name,Amount,Weight,Notes");
  // Two January workouts: each one row per entry that has sets (the skipped superset isn't there).
  expect(lines.slice(1)).toEqual([
    "2026-01-05,Pull,Barbell Row,3x10,95/95/85,",
    "2026-01-05,Pull,Bicep Curl,12>10>8,40>30>20,",
    "2026-01-12,Pull,Barbell Row,3x10,100/100/90,",
    "2026-01-12,Pull,Bicep Curl,12>10>8,40>30>20,",
  ]);
  await expect(section(page).getByTestId("last-csv")).toContainText("Last exported");
  expect(await snapshot()).toBe(before);

  // Re-import: the same names match, so there is nothing to decide, and the sets come back the same.
  await page.goto("/import");
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "export.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(heading(page)).toHaveText("Review import");
  await expect(page.getByRole("region", { name: "Similar names · same exercise?" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "New exercises" })).toHaveCount(0);
  await page.getByRole("button", { name: "Import 2 workouts" }).click();
  await expect(heading(page)).toHaveText("Import done");

  const list = await api.json<{ items: { id: string; date: string }[] }>("GET", "/v1/workouts?limit=100");
  const on = list.items.filter((w) => w.date === "2026-01-05");
  expect(on).toHaveLength(2);
  /**
   * Lists what a workout's isolated entries logged, leaving out entries with no sets.
   * @param id - The workout's id.
   * @returns Each exercise's name and the weight and reps of every segment, sorted by name.
   */
  const sets = async (id: string) =>
    (await api.json<any>("GET", `/v1/workouts/${id}`)).entries
      .filter((e: any) => e.variant)
      .map((e: any) => ({ name: e.variant.exercise_name, sets: e.sets.map((s: any) => s.segments.map((g: any) => [g.weight, g.reps])) }))
      .filter((e: any) => e.sets.length > 0)
      .sort((a: any, b: any) => a.name.localeCompare(b.name));
  expect(await sets(on[0].id)).toEqual(await sets(on[1].id));
  await api.dispose();
});

test("the JSON backup holds every entity as exact integers, and changes nothing", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const { routine } = await arrange(api);
  const before = JSON.stringify(await api.json("GET", "/v1/workouts?limit=100"));

  await page.goto("/settings/data");
  await expect(section(page).getByTestId("last-backup")).toHaveText("Never exported");
  const text = await downloadText(page, "Download JSON");
  const backup = JSON.parse(text);
  expect(backup.version).toBe(2);
  expect(backup.muscle_groups).toHaveLength(6);
  expect(backup.exercises.map((e: any) => e.name).sort()).toEqual(["Barbell Row", "Bicep Curl", "Tricep Pushdown"]);
  const curl = backup.exercises.find((e: any) => e.name === "Bicep Curl");
  // Version 2: equal muscle groups on the exercise; tracking and load on its unnamed variation.
  expect(curl.muscle_group_ids).toHaveLength(1);
  expect(curl.variations).toMatchObject([{ name: null, tracking: "weight_reps", load: "weighted" }]);
  expect(curl.variants.map((v: any) => v.scheme_key).sort()).toEqual(["1x12>10>8", "3x12"]);
  expect(curl.variants.find((v: any) => v.style === "drop").steps.map((s: any) => s.target_weight)).toEqual([4000, 3000, 2000]);
  expect(curl.variants[0].targets.length).toBeGreaterThan(0);
  expect(backup.supersets).toHaveLength(1);
  expect(backup.supersets[0].member_variant_ids).toHaveLength(2);
  expect(backup.routine_groups).toEqual([]);
  expect(backup.routines).toHaveLength(1);
  expect(backup.routines[0]).toMatchObject({ id: Number(routine.id), name: "Pull" });
  expect(backup.routines[0].items).toHaveLength(3);
  expect(backup.workouts).toHaveLength(3);
  const w = backup.workouts[0];
  expect(w).toMatchObject({ date: "2026-01-05", routine_name: "Pull" });
  expect(w.entries[0].sets[2].segments[0]).toMatchObject({ weight: 8500, reps: 10 });
  expect(w.entries[1].sets[0].segments.map((s: any) => s.weight)).toEqual([4000, 3000, 2000]);
  // Weights and durations are plain integers in the file itself.
  expect(text).not.toMatch(/"(weight|target_weight|reps|seconds|target_seconds)":\s*(-?\d+\.\d|")/);
  // No credentials.
  expect(text.toLowerCase()).not.toMatch(/password|token|session|hash/);
  await expect(section(page).getByTestId("last-backup")).toContainText("Last exported");
  expect(JSON.stringify(await api.json("GET", "/v1/workouts?limit=100"))).toBe(before);
  await api.dispose();
});

test("another account's data never appears in an export", async ({ signedIn: page }) => {
  const other = await Api.as(createAccount("other"));
  await arrange(other);
  await page.goto("/settings/data");
  const csv = await downloadText(page, "Download CSV");
  expect(csv.trim()).toBe("Date,Routine,Name,Amount,Weight,Notes");
  const backup = JSON.parse(await downloadText(page, "Download JSON"));
  expect(backup.exercises).toEqual([]);
  expect(backup.workouts).toEqual([]);
  await other.dispose();
});
