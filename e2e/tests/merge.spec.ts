/**
 * M4 gate: merge exercises (use case 19) and per-variation notes and muscle
 * groups (use cases 2 and 16). Arranged through the API; the merge and the
 * variation edit go through the UI; results are checked through the API.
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
