/**
 * M2 gate: deviations mid-workout (use case 7) and Start Empty Workout
 * (use case 8). None of them changes the routine.
 */
import { expect, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api } from "../support/stack";

test("skip, swap and add mid-workout leave the routine as it was @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench Press", "Chest");
  const dip = await makeExercise(api, "Dip", "Chest", { load: "bodyweight" });
  const raise = await makeExercise(api, "Lateral Raise", "Shoulders");
  const fly = await makeExercise(api, "Cable Fly", "Chest");
  const vb = await makeVariant(api, bench.variations[0].id, straight(3, 8, 135));
  const vd = await makeVariant(api, dip.variations[0].id, straight(3, 10, 0));
  const vr = await makeVariant(api, raise.variations[0].id, straight(3, 12, 20));
  await makeVariant(api, fly.variations[0].id, straight(3, 12, 40));
  const r = await makeRoutine(api, "Push A", [{ variant_id: vb.id }, { variant_id: vr.id }]);
  const before = await api.json("GET", `/v1/routines/${r.id}`);

  await page.goto("/");
  await page.getByRole("button", { name: "Start Push A" }).click();
  await expect(page.getByRole("heading", { name: "Bench Press" })).toBeVisible();

  // Swap Bench Press for Dip through the picker.
  await page.getByRole("button", { name: "Entry menu, Bench Press" }).click();
  await page.getByRole("menuitem", { name: "Swap exercise" }).click();
  const swap = page.getByRole("dialog", { name: "Swap Bench Press" });
  await swap.getByRole("button", { name: /^Dip/ }).click();
  await swap.getByRole("button", { name: /^Add Standard · 3 × 10/ }).click();
  await expect(page.getByRole("heading", { name: "Dip" })).toBeVisible();
  await expect(page.getByText("Swapped from Bench Press")).toBeVisible();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: BW × 10" })).toBeVisible();

  // Skip Lateral Raise.
  await page.getByRole("button", { name: "Next entry" }).click();
  await page.getByRole("button", { name: "Entry menu, Lateral Raise" }).click();
  await page.getByRole("menuitem", { name: "Skip" }).click();
  await expect(page.getByText("Skipped", { exact: true })).toBeVisible();

  // Add Cable Fly, which isn't in the routine, and do fewer sets than planned.
  await page.getByRole("button", { name: "Workout menu" }).click();
  await page.getByRole("menuitem", { name: "Add exercise" }).click();
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByRole("button", { name: /^Cable Fly/ }).click();
  await add.getByRole("button", { name: /^Add Standard · 3 × 12/ }).click();
  await expect(page.getByRole("heading", { name: "Cable Fly" })).toBeVisible();
  await expect(page.getByText(/entry 3 of 3/)).toBeVisible();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await page.getByRole("button", { name: "− Remove set" }).click();
  await page.getByRole("button", { name: "− Remove set" }).click();
  await expect(page.getByRole("button", { name: /^Done, set/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Workout done")).toBeVisible();

  const id = (await api.json("GET", "/v1/workouts")).items[0].id;
  const w = await api.json("GET", `/v1/workouts/${id}`);
  expect(w.entries.map((e: any) => [e.variant.exercise_name, e.status, e.ad_hoc])).toEqual([
    ["Dip", "done", false],
    ["Lateral Raise", "skipped", false],
    ["Cable Fly", "done", true],
  ]);
  expect(w.entries[0].swapped_from.id).toBe(vb.id);
  expect(w.entries[0].sets[0].variant_id).toBe(vd.id);
  const after = await api.json("GET", `/v1/routines/${r.id}`);
  expect(after.updated_at).toBe(before.updated_at);
  expect(after.items.map((i: any) => i.variant.id)).toEqual([vb.id, vr.id]);
  await api.dispose();
});

test("Start Empty Workout: add exercises as you go, logged as an Empty workout @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  await makeVariant(api, curl.variations[0].id, straight(3, 12, 30));
  await page.goto("/");
  await page.getByRole("button", { name: "Start Empty Workout" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Empty workout");
  await expect(page.getByText("No exercises yet")).toBeVisible();
  await page.getByRole("button", { name: "+ Add exercise" }).click();
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByRole("button", { name: /^Bicep Curl/ }).click();
  await add.getByRole("button", { name: /^Add Standard · 3 × 12/ }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: 30 × 12" })).toBeVisible();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Empty workout");

  const list = await api.json("GET", "/v1/workouts?routine_id=none");
  expect(list.items).toHaveLength(1);
  expect(list.items[0].routine_name).toBeNull();
  expect((await api.json("GET", "/v1/routines")).items).toHaveLength(0);
  await api.dispose();
});
