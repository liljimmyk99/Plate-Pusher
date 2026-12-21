/**
 * M4 gate: merge exercises (use case 19) and per-variation notes and muscle
 * groups (use cases 2 and 16). Arranged through the API; the merge and the
 * variation edit go through the UI; results are checked through the API.
 * Also moving and merging one variation (use case 19).
 */
import { expect, openVariationRow, test } from "../support/fixtures";
import { groupIds, makeExercise, makeRoutine, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";
import { loggedWorkout, reps } from "../support/workouts";

test("merge two exercises into one: variations move with their routines and history, after a can't-be-undone warning", async ({
  signedIn: page,
  account,
}) => {
  const api = await Api.as(account);
  const g = await groupIds(api);
  const curl = await makeExercise(api, "Curl");
  const hammer = await makeExercise(api, "Hammer Curl", "Back", { notes: "Thumbs up" });
  const cv = await makeVariant(api, curl.variations[0].id, straight(3, 10, 30));
  const hv = await makeVariant(api, hammer.variations[0].id, straight(3, 10, 25));
  const routine = await makeRoutine(api, "Arms A", [{ variant_id: cv.id }, { variant_id: hv.id }]);
  const workout = await loggedWorkout(api, "2026-11-25", routine.id, [[reps(30, 10)], [reps(25, 10)]]);

  await page.goto("/exercises");
  await page.getByRole("button", { name: "Select to merge" }).click();
  await page.getByRole("checkbox", { name: /^Curl/ }).click();
  await page.getByRole("checkbox", { name: /^Hammer Curl/ }).click();
  await page.getByRole("button", { name: "Merge 2 exercises" }).click();
  const dialog = page.getByRole("dialog", { name: "Merge 2 exercises" });
  await dialog.getByLabel("New exercise name").fill("Curls");
  await expect(dialog.getByRole("textbox", { name: "Name for Hammer Curl" })).toHaveValue("Hammer Curl");
  await dialog.getByRole("button", { name: "Continue" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Merge into Curls?" });
  await expect(confirm).toContainText("This can't be undone.");
  await confirm.getByRole("button", { name: "Merge exercises" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Curls" })).toBeVisible();
  await expect(await openVariationRow(page, "Hammer Curl")).toContainText("Thumbs up");

  // The sources are gone; the new exercise holds both variations and their variants.
  const list = await api.json<any>("GET", "/v1/exercises");
  expect(list.items.map((e: { name: string }) => e.name)).toEqual(["Curls"]);
  const merged = list.items[0];
  expect(merged.variations.map((v: { id: string; name: string }) => [v.id, v.name])).toEqual([
    [curl.variations[0].id, "Curl"],
    [hammer.variations[0].id, "Hammer Curl"],
  ]);
  // The new exercise has Curl's group; Hammer Curl's Back moves to its variation as an extra, with its notes.
  expect(merged.muscle_group_ids).toEqual([g.Arms]);
  expect(merged.variations[1]).toMatchObject({ extra_muscle_group_ids: [g.Back], notes: "Thumbs up" });
  expect(merged.variations[0].extra_muscle_group_ids).toEqual([]);
  // The routine and the logged workout point at the same variants, now under Curls.
  const r = await api.json<any>("GET", `/v1/routines/${routine.id}`);
  expect(r.items.map((i: any) => [i.variant.id, i.variant.exercise_name])).toEqual([
    [cv.id, "Curls"],
    [hv.id, "Curls"],
  ]);
  const w = await api.json<any>("GET", `/v1/workouts/${workout.workout.id}`);
  expect(w.entries.map((e: any) => [e.variant.id, e.sets.length])).toEqual([
    [cv.id, 1],
    [hv.id, 1],
  ]);
  await api.dispose();
});

test("a variation's own notes and extra muscle groups", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const g = await groupIds(api);
  const curl = await makeExercise(api, "Curl");
  const incline = await makeVariation(api, curl.id, "Incline", "Standing");

  await page.goto(`/exercises/${curl.id}`);
  const group = await openVariationRow(page, "Incline");
  await group.getByRole("button", { name: "Edit Incline" }).click();
  await page.getByRole("menuitem", { name: "Muscle groups" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Curl · Incline" });
  await expect(dialog).toContainText("Always: Arms");
  await dialog.getByLabel("How to do it (optional)").fill("Squeeze at the top");
  await dialog.getByRole("button", { name: "Shoulders" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(group.getByRole("list", { name: "Extra muscle groups for Incline" })).toHaveText("Shoulders");
  await expect(group.getByRole("list", { name: "Notes for Incline" })).toContainText("Squeeze at the top");

  const v = (await api.json<any>("GET", `/v1/exercises/${curl.id}`)).variations.find((x: { id: string }) => x.id === incline.id);
  expect(v.notes).toBe("Squeeze at the top");
  expect(v.extra_muscle_group_ids).toEqual([g.Shoulders]);
  expect([...v.effective_muscle_group_ids].sort()).toEqual([g.Arms, g.Shoulders].sort());

  // Shown under the display name while logging.
  const variant = await makeVariant(api, incline.id, straight(1, 10, 20));
  const routine = await makeRoutine(api, "Arms A", [{ variant_id: variant.id }]);
  await page.goto("/");
  await page.getByRole("button", { name: `Start ${routine.name}` }).click();
  await expect(page.getByText("Incline", { exact: true })).toBeVisible();
  await page.getByText("How to").click();
  await expect(page.getByText("Squeeze at the top")).toBeVisible();
  await api.dispose();
});

test("move a variation added to the wrong exercise, then merge an exercise into another's variation", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const g = await groupIds(api);
  const curl = await makeExercise(api, "Bicep Curl");
  const wrong = await makeVariation(api, curl.id, "Seated Leg Curl", "Standing");
  const leg = await makeExercise(api, "Leg Curl", "Legs");
  const wv = await makeVariant(api, wrong.id, straight(3, 10, 50));
  const lv = await makeVariant(api, leg.variations[0].id, straight(3, 10, 70));
  const routine = await makeRoutine(api, "Legs A", [{ variant_id: wv.id }, { variant_id: lv.id }]);
  const { workout } = await loggedWorkout(api, "2026-11-25", routine.id, [[reps(50, 10)], [reps(70, 8)]]);

  // Move: its own variation on the right exercise, whose unnamed one gets a name.
  await page.goto(`/exercises/${curl.id}`);
  const group = await openVariationRow(page, "Seated Leg Curl");
  await group.getByRole("button", { name: "Edit Seated Leg Curl" }).click();
  await page.getByRole("menuitem", { name: "Move or merge…" }).click();
  let dialog = page.getByRole("dialog", { name: "Move or merge Seated Leg Curl" });
  await dialog.getByRole("button", { name: "Other exercise" }).click();
  await dialog.getByRole("button", { name: "Leg Curl", exact: true }).click();
  await dialog.getByRole("radio", { name: "Keep it as its own variation" }).click();
  await dialog.getByLabel("Name the variation Leg Curl already has").fill("Lying");
  await dialog.getByLabel("Name for this variation").fill("Seated");
  await dialog.getByRole("button", { name: "Continue" }).click();
  let confirm = page.getByRole("alertdialog", { name: "Move Seated Leg Curl to Leg Curl?" });
  await expect(confirm).toContainText("This can't be undone.");
  await confirm.getByRole("button", { name: "Move variation" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Leg Curl" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Variation Seated" })).toBeVisible();
  let e = await api.json<any>("GET", `/v1/exercises/${leg.id}`);
  expect(e.variations.map((v: any) => [v.id, v.name, v.effective_muscle_group_ids])).toEqual([
    [leg.variations[0].id, "Lying", [g.Legs]],
    [wrong.id, "Seated", [g.Legs]],
  ]);
  let w = await api.json<any>("GET", `/v1/workouts/${workout.id}`);
  expect(w.entries.map((x: any) => x.variant.id)).toEqual([wv.id, lv.id]);

  // Merge: a single-variation exercise into Lying, which has the same scheme.
  const dupe = await makeExercise(api, "Hamstring Curl", "Legs");
  const dv = await makeVariant(api, dupe.variations[0].id, straight(3, 10, 60));
  const r2 = await makeRoutine(api, "Legs B", [{ variant_id: dv.id }]);
  const second = await loggedWorkout(api, "2026-11-26", r2.id, [[reps(60, 9)]]);
  await page.goto(`/exercises/${dupe.id}`);
  await page.getByRole("button", { name: "Edit Hamstring Curl" }).click();
  await page.getByRole("menuitem", { name: "Move or merge…" }).click();
  dialog = page.getByRole("dialog", { name: "Move or merge Hamstring Curl" });
  await dialog.getByRole("button", { name: "Leg Curl", exact: true }).click();
  await dialog.getByRole("radio", { name: "Merge into Lying" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  confirm = page.getByRole("alertdialog", { name: "Merge Hamstring Curl into Leg Curl · Lying?" });
  await expect(confirm).toContainText("Both have 3 × 10.");
  await confirm.getByRole("button", { name: "Merge variation" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Leg Curl" })).toBeVisible();

  const list = await api.json<any>("GET", "/v1/exercises");
  expect(list.items.map((x: any) => x.name).sort()).toEqual(["Bicep Curl", "Leg Curl"]);
  const kept = await api.json<any>("GET", `/v1/variants/${lv.id}/history`);
  expect(kept.items.map((x: any) => x.sets.map((s: any) => [s.segments[0].weight, s.segments[0].reps]))).toEqual([[[6000, 9]], [[7000, 8]]]);
  w = await api.json<any>("GET", `/v1/workouts/${second.workout.id}`);
  expect([w.entries[0].variant.id, w.entries[0].variant.target_weight]).toEqual([lv.id, 7000]);
  const r = await api.json<any>("GET", `/v1/routines/${r2.id}`);
  expect(r.items[0].variant.id).toBe(lv.id);
  await api.dispose();
});
