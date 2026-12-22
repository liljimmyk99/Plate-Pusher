/**
 * M4 gate: import (use case 12). Upload a Markdown table, .xlsx or .csv, review
 * it, answer the similar names, import, and undo. Generic names only.
 */
import type { Page } from "@playwright/test";
import { expect, heading, test } from "../support/fixtures";
import { makeExercise } from "../support/library";
import { Api } from "../support/stack";
import { xlsx } from "../support/xlsx";

/**
 * Builds a Markdown log with the six import columns.
 * @param rows - Each row's cells, separated by ` | `.
 * @returns The file's bytes.
 */
const md = (rows: string[]) =>
  Buffer.from(["| Date | Routine | Name | Amount | Weight | Notes |", "|---|---|---|---|---|---|", ...rows.map((r) => `| ${r} |`)].join("\n") + "\n");

/**
 * Uploads a file on the Import tab and waits for its review.
 * @param page - The signed-in page.
 * @param name - The file's name.
 * @param buffer - The file's bytes.
 * @param mimeType - The file's MIME type.
 */
const upload = async (page: Page, name: string, buffer: Buffer, mimeType = "text/plain") => {
  await page.goto("/import");
  await page.getByLabel("Choose a file to import").setInputFiles({ name, mimeType, buffer });
  await expect(heading(page)).toHaveText("Review import");
};

/**
 * Finds the button that imports the reviewed workouts.
 * @param page - The page showing the review.
 * @returns A locator for the button.
 */
const importButton = (page: Page) => page.getByRole("button", { name: /^Import \d+ workouts?$/ });

/**
 * Chooses the muscle group of a new exercise in the review.
 * @param page - The page showing the review.
 * @param name - The exercise's name in the file.
 * @param group - The muscle group's name.
 */
async function chooseGroup(page: Page, name: string, group: string) {
  await page.getByRole("listitem", { name, exact: true }).getByRole("button", { name: group, exact: true }).click();
}

const FILE = md([
  "2026-03-02 | Push | Bench-Press | 3x10 | 135 | ",
  "2026-03-02 | Push | Cable Fly (slow) | 3x12 | 30 | ",
  "2026-03-02 | Push | Lat Row [Each Hand] | 15x12x12 | 25 + bar(25) | ",
  "2026-03-02 | Push | Chin Up | 3x8 | 5 pound assist | ",
  "2026-03-02 | Push | Mystery Lift | lots | 5 | ",
]);

test("imports a Markdown table with a similar name, then undoes it", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench Press", "Chest");
  const before = await api.json<{ items: { name: string }[] }>("GET", "/v1/exercises");

  await upload(page, "log.md", FILE);

  // Each row as it was parsed, next to the line in the file.
  const parsed = page.getByRole("table", { name: "Rows" });
  await expect(parsed.getByRole("row", { name: /Bench-Press/ })).toContainText("3 × 10 @ 135");
  await expect(parsed.getByRole("row", { name: /Cable Fly/ })).toContainText("3 × 12 @ 30 · slow");
  await expect(parsed.getByRole("row", { name: /Lat Row/ })).toContainText("3 sets: 15, 12, 12 @ 50 · Each Hand");
  await expect(parsed.getByRole("row", { name: /Chin Up/ })).toContainText("3 × 8 @ Assist 5");
  await expect(parsed.getByText("| 2026-03-02 | Push | Chin Up | 3x8 | 5 pound assist | |")).toBeVisible();
  // The line it couldn't read is listed with the reason, not imported.
  const problem = parsed.getByRole("row", { name: /Mystery Lift/ });
  await expect(problem).toContainText("lots");
  await expect(problem.getByText("Problem", { exact: true })).toBeVisible();
  const summary = page.getByRole("list", { name: "Import summary" });
  await expect(summary).toContainText("1 workout");
  await expect(summary).toContainText("1 similar name");
  await expect(summary).toContainText("3 new exercises");
  await expect(summary).toContainText("1 problem row");

  // Import is blocked until the similar name is answered (and the new exercises have a muscle group).
  await expect(importButton(page)).toBeDisabled();
  const similar = page.getByRole("region", { name: "Similar names · same exercise?" });
  await expect(similar).toContainText("Bench-Press ≈ Bench Press");
  await similar.getByRole("button", { name: "Same exercise" }).click();
  await expect(importButton(page)).toBeDisabled();
  await expect(page.getByText(/3 new exercises still to set up/)).toBeVisible();
  await chooseGroup(page, "Cable Fly", "Chest");
  await chooseGroup(page, "Lat Row", "Back");
  await expect(importButton(page)).toBeDisabled();
  await chooseGroup(page, "Chin Up", "Back");
  await expect(importButton(page)).toBeEnabled();
  await importButton(page).click();

  await expect(heading(page)).toHaveText("Import done");
  const result = page.getByRole("list", { name: "Import result" });
  await expect(result).toContainText("1 workout");
  await expect(result).toContainText("4 entries");
  await expect(result).toContainText("3 new exercises");
  await expect(result).toContainText("1 alias saved");
  await expect(result).toContainText("1 row skipped");

  // What the log now holds.
  const list = await api.json<{ items: { id: string; date: string; routine_name: string }[] }>("GET", "/v1/workouts");
  expect(list.items).toHaveLength(1);
  expect(list.items[0]).toMatchObject({ date: "2026-03-02", routine_name: "Push" });
  const workout = await api.json<any>("GET", `/v1/workouts/${list.items[0].id}`);
  const byName = Object.fromEntries(workout.entries.map((e: any) => [e.variant.exercise_name, e]));
  expect(Object.keys(byName).sort()).toEqual(["Bench Press", "Cable Fly", "Chin Up", "Lat Row"]);
  expect(byName["Bench Press"].variant.exercise_id).toBe(bench.id);
  expect(byName["Bench Press"].sets.map((s: any) => s.segments[0])).toEqual(Array(3).fill({ weight: 13500, reps: 10, seconds: null, to_failure: false }));
  expect(byName["Lat Row"].sets.map((s: any) => s.segments[0].reps)).toEqual([15, 12, 12]);
  expect(byName["Lat Row"].sets[0].segments[0].weight).toBe(5000);
  expect(byName["Cable Fly"].notes).toContain("slow");
  expect(byName["Chin Up"].variant.load).toBe("assisted");
  expect(byName["Chin Up"].sets[0].segments[0].weight).toBe(500);
  // The existing bench variant's target load wasn't touched.
  const benchAfter = await api.json<any>("GET", `/v1/exercises/${bench.id}`);
  expect(benchAfter.name).toBe("Bench Press");

  // "Same exercise" saved the alias: the next import matches the name by itself.
  await page.goto("/import");
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "again.md", mimeType: "text/plain", buffer: FILE });
  await expect(heading(page)).toHaveText("Review import");
  await expect(page.getByRole("region", { name: "Similar names · same exercise?" })).toHaveCount(0);
  const matched = page.getByRole("region", { name: "Matched exercises" });
  await expect(matched.getByRole("listitem", { name: "Bench-Press" })).toContainText("Bench Press");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(heading(page)).toHaveText("Import");

  // Undo removes everything the import added: workouts, new exercises and the alias.
  await page.getByRole("button", { name: "Undo import log.md" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("deletes 1 workout");
  await expect(confirm.getByRole("region", { name: "Exercises" }).getByRole("listitem")).toHaveText(["Chin Up", "Lat Row", "Cable Fly"]);
  await expect(confirm.getByRole("region", { name: /Saved names/ })).toContainText("Bench-Press");
  await expect(confirm.getByRole("button", { name: "Undo, keep exercises" })).toBeVisible();
  await confirm.getByRole("button", { name: "Undo and remove exercises" }).click();
  await expect(page.getByRole("listitem", { name: "log.md" })).toContainText("Undone");
  expect((await api.json<{ items: unknown[] }>("GET", "/v1/workouts")).items).toHaveLength(0);
  const after = await api.json<{ items: { name: string }[] }>("GET", "/v1/exercises");
  expect(after.items.map((e) => e.name).sort()).toEqual(before.items.map((e) => e.name).sort());
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "third.md", mimeType: "text/plain", buffer: FILE });
  await expect(page.getByRole("region", { name: "Similar names · same exercise?" })).toBeVisible();
  await api.dispose();
});

test("undo can delete the workouts and keep the exercises the import created", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await upload(page, "log.md", md(["2026-03-02 | Push | Cable Fly | 3x12 | 30 | "]));
  await chooseGroup(page, "Cable Fly", "Chest");
  await importButton(page).click();
  await expect(heading(page)).toHaveText("Import done");
  expect((await api.json<{ items: unknown[] }>("GET", "/v1/workouts")).items).toHaveLength(1);

  await page.getByRole("button", { name: "Undo import" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByRole("region", { name: "Exercises" })).toContainText("Cable Fly");
  await confirm.getByRole("button", { name: "Undo, keep exercises" }).click();
  await expect(confirm).toBeHidden();

  expect((await api.json<{ items: unknown[] }>("GET", "/v1/workouts")).items).toHaveLength(0);
  const exercises = await api.json<{ items: { name: string }[] }>("GET", "/v1/exercises");
  expect(exercises.items.map((e) => e.name)).toEqual(["Cable Fly"]);
  // It is an ordinary exercise now: the next import matches it by name.
  await upload(page, "again.md", md(["2026-03-09 | Push | Cable Fly | 3x12 | 30 | "]));
  await expect(page.getByRole("region", { name: "New exercises" })).toHaveCount(0);
  await expect(importButton(page)).toBeEnabled();
  await api.dispose();
});

test("an import can also be saved as a routine, which undo removes", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await makeExercise(api, "Bicep Curl", "Arms");
  await makeExercise(api, "Tricep Pushdown", "Arms");
  await upload(page, "log.md", md([
    "2026-03-02 | Arms | Bicep Curl + Tricep Pushdown | 3x12 ; 3x10 | 30 ; 60 | ",
    "2026-03-02 | Arms | Cable Fly | 3x12 | 30 | ",
  ]));
  await chooseGroup(page, "Cable Fly", "Chest");
  const section = page.getByRole("region", { name: "Save as a routine too" });
  await section.getByRole("switch", { name: "Save as a routine too" }).click();
  await expect(section.getByLabel("Routine name")).toHaveValue("Arms");
  await section.getByLabel("Routine name").fill("My Arms Day");
  await importButton(page).click();
  await expect(heading(page)).toHaveText("Import done");
  await expect(page.getByRole("list", { name: "Import result" })).toContainText("1 routine saved");

  // The routine lists the workout's exercises in order, and the workout points at it.
  const routines = await api.json<{ items: { id: string; name: string; item_count: number }[] }>("GET", "/v1/routines");
  expect(routines.items).toMatchObject([{ name: "My Arms Day", item_count: 2 }]);
  const detail = await api.json<any>("GET", `/v1/routines/${routines.items[0].id}`);
  expect(detail.items[0].superset.members.map((m: any) => m.variant.exercise_name)).toEqual(["Bicep Curl", "Tricep Pushdown"]);
  expect(detail.items[1].variant.exercise_name).toBe("Cable Fly");
  const list = await api.json<{ items: { routine_id: string; routine_name: string }[] }>("GET", "/v1/workouts");
  expect(list.items[0]).toMatchObject({ routine_id: routines.items[0].id, routine_name: "My Arms Day" });
  await page.goto("/routines");
  await expect(page.getByText("My Arms Day").first()).toBeVisible();

  // Undo names the routine and removes it with the workouts, even when the exercises are kept.
  await page.goto("/import");
  await page.getByRole("button", { name: "Undo import log.md" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByRole("region", { name: "Routine" })).toContainText("My Arms Day");
  await confirm.getByRole("button", { name: "Undo, keep exercises" }).click();
  await expect(confirm).toBeHidden();
  expect((await api.json<{ items: unknown[] }>("GET", "/v1/routines")).items).toHaveLength(0);
  const exercises = await api.json<{ items: { name: string }[] }>("GET", "/v1/exercises");
  expect(exercises.items.map((e) => e.name).sort()).toEqual(["Bicep Curl", "Cable Fly", "Tricep Pushdown"]);
  await api.dispose();
});

test("'Different' creates a new exercise instead of merging", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await makeExercise(api, "Bench Press", "Chest");
  await upload(page, "log.md", md(["2026-03-02 | | Bench-Press | 3x10 | 135 | "]));
  await page.getByRole("button", { name: "Different" }).click();
  await expect(importButton(page)).toBeDisabled(); // a new exercise needs its muscle group
  await chooseGroup(page, "Bench-Press", "Chest");
  await importButton(page).click();
  await expect(heading(page)).toHaveText("Import done");
  const exercises = await api.json<{ items: { name: string }[] }>("GET", "/v1/exercises");
  expect(exercises.items.map((e) => e.name).sort()).toEqual(["Bench Press", "Bench-Press"]);
  await api.dispose();
});

test("imports an .xlsx with supersets", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await makeExercise(api, "Bicep Curl", "Arms");
  await makeExercise(api, "Tricep Pushdown", "Arms");
  const file = xlsx([
    ["Date", "Routine", "Name", "Amount", "Weight", "Notes"],
    ["2026-03-03", "Arms", "Bicep Curl + Tricep Pushdown", "3x12 ; 3x10", "30 ; 60", "supersetted"],
    ["2026-03-03", "Arms", "Bicep Curl", "12>10>8", "40>30>20", ""],
  ]);
  await upload(page, "arms.xlsx", file, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

  const parsed = page.getByRole("table", { name: "Rows" });
  const superset = parsed.getByRole("row", { name: /Tricep Pushdown/ });
  await expect(superset).toContainText("Bicep Curl · 3 × 12 @ 30");
  await expect(superset).toContainText("Tricep Pushdown · 3 × 10 @ 60");
  await expect(superset.getByText("Superset", { exact: true })).toBeVisible();
  await expect(parsed.getByRole("row", { name: /40>30>20/ })).toContainText("12 @ 40 → 10 @ 30 → 8 @ 20");
  // Both exercises exist already: nothing to decide.
  await expect(page.getByRole("region", { name: "Similar names · same exercise?" })).toHaveCount(0);
  await expect(importButton(page)).toBeEnabled();
  await importButton(page).click();
  await expect(heading(page)).toHaveText("Import done");

  const supersets = await api.json<{ items: { members: { variant: { exercise_name: string } }[] }[] }>("GET", "/v1/supersets");
  expect(supersets.items).toHaveLength(1);
  expect(supersets.items[0].members.map((m) => m.variant.exercise_name)).toEqual(["Bicep Curl", "Tricep Pushdown"]);
  const list = await api.json<{ items: { id: string }[] }>("GET", "/v1/workouts");
  const workout = await api.json<any>("GET", `/v1/workouts/${list.items[0].id}`);
  const entry = workout.entries.find((e: any) => e.superset);
  expect(entry.sets.map((s: any) => s.round_number).sort()).toEqual([1, 1, 2, 2, 3, 3]);
  expect(entry.notes).toContain("supersetted");
  expect(workout.entries).toHaveLength(2);
  await api.dispose();
});

test("a file without dates asks for the workout's date, and a template downloads", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await page.goto("/import");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download template" }).click()]);
  expect(download.suggestedFilename()).toBe("plate-pusher-import-template.xlsx");

  await upload(page, "no-dates.csv", Buffer.from("Name,Amount,Weight\nPull Up,3x8,BW + 10\nPlank,3x45s,\n"), "text/csv");
  await expect(page.getByRole("heading", { level: 2, name: "When was this workout?" })).toBeVisible();
  await page.getByLabel("Date", { exact: true }).fill("2026-02-20");
  await page.getByLabel("Routine (optional)").fill("Pull day");
  await chooseGroup(page, "Pull Up", "Back");
  await chooseGroup(page, "Plank", "Legs");
  await importButton(page).click();
  await expect(heading(page)).toHaveText("Import done");
  const list = await api.json<{ items: { date: string; routine_name: string }[] }>("GET", "/v1/workouts");
  expect(list.items).toMatchObject([{ date: "2026-02-20", routine_name: "Pull day" }]);
  const exercises = await api.json<{ items: { name: string; variations: { load: string; tracking: string }[] }[] }>("GET", "/v1/exercises");
  expect(exercises.items.find((e) => e.name === "Pull Up")!.variations[0]).toMatchObject({ load: "bodyweight", tracking: "weight_reps" });
  expect(exercises.items.find((e) => e.name === "Plank")!.variations[0]).toMatchObject({ tracking: "duration" });
  await api.dispose();
});

test("pasted text from Notes: title prefills the date and routine, 15x12x10 is a drop, Bar + 5 is 5, Superset splits", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const text = [
    "Push Hybrid 3/12",
    "Name\tAmount\tWeight",
    "Cable Raise\t15x12x10\t10",
    "Military Press\t3 x 14\tBar + 5LBS",
    "Chest Fly Superset Push Up\t3 x 10\t10 LBS",
  ].join("\n");
  await page.goto("/import");
  await page.getByLabel("Workout text").fill(text);
  await page.getByRole("button", { name: "Review pasted text" }).click();
  await expect(heading(page)).toHaveText("Review import");
  const year = new Date().getFullYear();
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue(`${year}-03-12`);
  await expect(page.getByLabel("Routine (optional)")).toHaveValue("Push Hybrid");
  for (const name of ["Cable Raise", "Military Press", "Chest Fly", "Push Up"]) await chooseGroup(page, name, "Chest");
  await importButton(page).click();
  await expect(heading(page)).toHaveText("Import done");

  const list = await api.json<{ items: { id: string; date: string; routine_name: string }[] }>("GET", "/v1/workouts");
  expect(list.items).toMatchObject([{ date: `${year}-03-12`, routine_name: "Push Hybrid" }]);
  type Seg = { weight: number; reps: number };
  type Entry = { superset: unknown; sets: { segments: Seg[] }[] };
  const w = await api.json<{ entries: Entry[] }>("GET", `/v1/workouts/${list.items[0].id}`);
  expect(w.entries).toHaveLength(3);
  expect(w.entries[0].sets).toHaveLength(1);
  expect(w.entries[0].sets[0].segments.map((s) => s.reps)).toEqual([15, 12, 10]);
  expect(w.entries[1].sets[0].segments[0].weight).toBe(500);
  expect(w.entries[2].superset).not.toBeNull();
  await api.dispose();
});

test("a file that isn't a workout table is refused with a reason", async ({ signedIn: page }) => {
  await page.goto("/import");
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from("Foo,Bar\n1,2\n") });
  await expect(page.getByText("The file needs Name, Amount and Weight columns.")).toBeVisible();
  await expect(heading(page)).toHaveText("Import");
});
