/**
 * M2 gate: history (use case 10) and the log/plan split (root §5): past
 * workouts never change when the plan does, and anything with logged sets
 * is archived rather than deleted.
 */
import { expect, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeSuperset, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";
import { browserToday, finishWorkout, logSet, quickWorkout, startWorkout } from "../support/workouts";

test("an exercise, variation, variant and superset with logged sets can't be deleted, only archived; load is locked", async ({ account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const push = await makeExercise(api, "Tricep Pushdown");
  const incline = await makeVariation(api, curl.id, "Incline bench", "Standard");
  const v = await makeVariant(api, incline.id, straight(3, 10, 25));
  const ss = await makeSuperset(api, [
    { variationId: curl.variations[0].id, scheme: straight(3, 12, 30) },
    { variationId: push.variations[0].id, scheme: straight(3, 12, 50) },
  ]);
  const r = await makeRoutine(api, "Arms", [{ variant_id: v.id }, { superset_id: ss.id }]);
  const w = await startWorkout(api, "2026-11-20", r.id);
  await logSet(api, w.id, w.entries[0].id, [{ weight: 2500, reps: 10 }]);
  await logSet(api, w.id, w.entries[1].id, [{ weight: 3000, reps: 12 }], { variant_id: ss.members[0].variant.id });
  await finishWorkout(api, w.id);
  await api.json("PUT", `/v1/routines/${r.id}/items`, { items: [] });

  /**
   * Tries to delete something.
   * @param path - The path to delete.
   * @returns "deleted", or the error code of a 409 refusal (undefined for any other error).
   */
  const code = async (path: string) => {
    try {
      await api.json("DELETE", path);
      return "deleted";
    } catch (err) {
      return /= 409: .*"code":"(\w+)"/.exec(String(err))?.[1];
    }
  };
  expect(await code(`/v1/variants/${v.id}`)).toBe("variant_has_history");
  expect(await code(`/v1/variations/${incline.id}`)).toBe("variation_has_history");
  expect(await code(`/v1/exercises/${curl.id}`)).toBe("exercise_has_history");
  expect(await code(`/v1/supersets/${ss.id}`)).toBe("superset_has_history");
  await expect(api.json("PATCH", `/v1/variations/${incline.id}`, { load: "assisted" })).rejects.toThrow(/load_locked/);
  for (const path of [`/v1/variants/${v.id}`, `/v1/variations/${incline.id}`, `/v1/exercises/${curl.id}`, `/v1/supersets/${ss.id}`]) {
    expect((await api.json("POST", `${path}/archive`)).archived).toBe(true);
  }
  await api.dispose();
});

test("editing a target or routine afterwards leaves past workouts unchanged; logging leaves the routine's modified date", async ({ account }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(3, 5, 185));
  const r = await makeRoutine(api, "Legs A", [{ variant_id: v.id }]);
  const before = await api.json("GET", `/v1/routines/${r.id}`);
  const done = await quickWorkout(api, "2026-11-20", r.id);
  expect((await api.json("GET", `/v1/routines/${r.id}`)).updated_at).toBe(before.updated_at);
  const snapshot = JSON.stringify((await api.json("GET", `/v1/workouts/${done.workout.id}`)).entries.map((e: any) => e.sets));

  await api.json("PATCH", `/v1/variants/${v.id}`, { target_weight: 22500 });
  await api.json("PATCH", `/v1/exercises/${squat.id}`, { name: "High-bar Squat" });
  await api.json("PATCH", `/v1/routines/${r.id}`, { name: "Legs A · Heavy" });
  await api.json("PUT", `/v1/routines/${r.id}/items`, { items: [] });
  await api.json("DELETE", `/v1/routines/${r.id}`);

  const after = await api.json("GET", `/v1/workouts/${done.workout.id}`);
  expect(JSON.stringify(after.entries.map((e: any) => e.sets))).toBe(snapshot);
  expect(after.routine_name).toBe("Legs A");
  await api.dispose();
});

test("History by week: open a workout, edit a set, then delete it", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench Press", "Chest");
  const v = await makeVariant(api, bench.variations[0].id, straight(2, 10, 135));
  const r = await makeRoutine(api, "Push A", [{ variant_id: v.id }]);
  const today = await browserToday(page);
  const done = await quickWorkout(api, today, r.id);
  await quickWorkout(api, today); // an empty workout

  await page.goto("/history");
  const week = page.getByRole("region", { name: "This week" });
  await expect(week.getByText(/^2 of 3/)).toBeVisible();
  await expect(week.getByRole("link", { name: /, Empty workout,/ })).toBeVisible();
  await week.getByRole("link", { name: /, Push A,/ }).click();
  const detail = page.getByRole("article", { name: "Push A" });
  await expect(detail.getByText("Planned 2 × 10 @ 135")).toBeVisible();
  await expect(detail.getByText("Set 1: 135 × 10")).toBeVisible();

  // Filter to empty workouts.
  await page.getByRole("combobox", { name: "Routine" }).click();
  await page.getByRole("option", { name: "Empty workouts" }).click();
  await expect(page.getByRole("link", { name: /, Push A,/ })).toBeHidden();
  await page.getByRole("button", { name: "Clear filters" }).click();

  await detail.getByRole("button", { name: "Edit" }).click();
  await detail.getByLabel("Weight, Bench Press set 1").fill("137.5");
  await detail.getByRole("button", { name: "Save Bench Press set 1" }).click();
  await detail.getByRole("button", { name: "Done editing" }).click();
  await expect(detail.getByText("Set 1: 137.5 × 10")).toBeVisible();
  // Editing history never changes the target.
  expect((await api.json("GET", `/v1/variants/${v.id}`)).target_weight).toBe(13500);

  await detail.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete workout" }).click();
  await expect(page.getByRole("link", { name: /, Push A,/ })).toBeHidden();
  await expect(api.json("GET", `/v1/workouts/${done.workout.id}`)).rejects.toThrow(/404/);
  await api.dispose();
});
