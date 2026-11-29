/**
 * M2 gate: Today (use case 18): Resume, the Suggested routine (gone longest
 * without being done, never-done first) and Start Empty Workout.
 */
import { expect, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api } from "../support/stack";
import { quickWorkout } from "../support/workouts";

test("the Suggested routine follows finished workouts; Resume returns to the workout in progress", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(1, 5, 185));
  const a = await makeRoutine(api, "Legs A", [{ variant_id: v.id }]);
  const b = await makeRoutine(api, "Legs B", [{ variant_id: v.id }]);
  const c = await makeRoutine(api, "Legs C", [{ variant_id: v.id }]);
  await quickWorkout(api, "2026-11-10", a.id);
  await quickWorkout(api, "2026-11-12", b.id);

  await page.reload();
  // Never done first: Legs C.
  await expect(page.getByRole("listitem", { name: "Legs C (suggested)" })).toBeVisible();
  await quickWorkout(api, "2026-11-14", c.id);
  await page.reload();
  // Then the oldest last done: Legs A. The list keeps the user's order.
  await expect(page.getByRole("listitem", { name: "Legs A (suggested)" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Routines" }).getByRole("listitem")).toHaveText([/^Legs A/, /^Legs B/, /^Legs C/]);

  // Start Legs A; go back to Today, which offers Resume and blocks another start.
  await page.getByRole("button", { name: "Start Legs A" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Legs A");
  await page.goto("/");
  const card = page.getByRole("region", { name: "Workout in progress" });
  await expect(card).toContainText("0 of 1 done");
  await expect(page.getByRole("button", { name: "Start Legs B" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Start Empty Workout" })).toBeDisabled();
  await card.getByRole("link", { name: "Resume workout" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("link", { name: "Done" }).click();
  // Finished today: Legs B is now the one gone longest.
  await expect(page.getByRole("listitem", { name: "Legs B (suggested)" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Last workout: Legs A/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start Empty Workout" })).toBeEnabled();
  await api.dispose();
});
