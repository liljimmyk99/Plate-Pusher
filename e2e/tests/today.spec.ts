/**
 * M2 gate (redrawn in M6): Today (use case 18): Resume, one routine per group
 * (gone longest without being done, never-done first) and Start Empty Workout.
 */
import { expect, test } from "../support/fixtures";
import { makeExercise, makeGroup, makeRoutine, makeVariant, straight } from "../support/library";
import { Api } from "../support/stack";
import { quickWorkout } from "../support/workouts";

test("the most overdue routine follows finished workouts; Resume returns to the workout in progress", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(1, 5, 185));
  const a = await makeRoutine(api, "Legs A", [{ variant_id: v.id }]);
  const b = await makeRoutine(api, "Legs B", [{ variant_id: v.id }]);
  const c = await makeRoutine(api, "Legs C", [{ variant_id: v.id }]);
  await quickWorkout(api, "2026-11-10", a.id);
  await quickWorkout(api, "2026-11-12", b.id);

  await page.reload();
  // Never done first: Legs C. The others wait behind "2 more routines".
  const noGroup = page.getByRole("list", { name: "No group" });
  await expect(noGroup.getByRole("listitem")).toHaveText([/^Legs C\s*Most overdue/]);
  await quickWorkout(api, "2026-11-14", c.id);
  await page.reload();
  // Then the oldest last done: Legs A, with the rest in the user's order.
  await expect(noGroup.getByRole("listitem")).toHaveText([/^Legs A\s*Most overdue/]);
  await page.getByRole("button", { name: "2 more routines in No group" }).click();
  await expect(noGroup.getByRole("listitem")).toHaveText([/^Legs A/, /^Legs B/, /^Legs C/]);

  // Start Legs A; go back to Today, which offers Resume and blocks another start.
  await page.getByRole("button", { name: "Start Legs A" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Legs A");
  await page.goto("/");
  const card = page.getByRole("region", { name: "Workout in progress" });
  await expect(card).toContainText("0 of 1 done");
  await page.getByRole("button", { name: "2 more routines in No group" }).click();
  await expect(page.getByRole("button", { name: "Start Legs B" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Start Empty Workout" })).toBeDisabled();
  await card.getByRole("link", { name: "Resume workout" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("link", { name: "Done" }).click();
  // Finished today: Legs B is now the one gone longest.
  await expect(noGroup.getByRole("listitem")).toHaveText([/^Legs B\s*Most overdue/]);
  await expect(page.getByRole("link", { name: /^Last workout: Legs A/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start Empty Workout" })).toBeEnabled();
  await api.dispose();
});

test("Today lists one routine per group, most overdue first, and expands a group", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const press = await makeExercise(api, "Bench Press", "Chest");
  const v = await makeVariant(api, press.variations[0].id, straight(3, 8, 135));
  const items = [{ variant_id: v.id }];
  const push = await makeGroup(api, "Push");
  const legs = await makeGroup(api, "Legs");
  const pushA = await makeRoutine(api, "Push A", items, push.id);
  const pushB = await makeRoutine(api, "Push B", items, push.id);
  const legsA = await makeRoutine(api, "Legs A", items, legs.id);
  await makeRoutine(api, "Legs B", items, legs.id); // never done
  const core = await makeRoutine(api, "Core", items);
  await quickWorkout(api, "2026-11-10", legsA.id);
  await quickWorkout(api, "2026-11-12", pushA.id);
  await quickWorkout(api, "2026-11-13", core.id);
  await quickWorkout(api, "2026-11-14", pushB.id);
  await page.reload();

  // One pick per group: Legs B (never done), Push A (11-12), then No group's Core (11-13).
  const starts = page.getByRole("button", { name: /^Start (?!Empty)/ });
  await expect(starts).toHaveCount(3);
  expect(await starts.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(["Start Legs B", "Start Push A", "Start Core"]);
  // Only the very first row is highlighted.
  await expect(page.getByText(/Most overdue/)).toHaveCount(1);
  await expect(page.getByRole("list", { name: "Legs" }).getByRole("listitem")).toHaveText([/^Legs B\s*Most overdue/]);
  await expect(page.getByRole("list", { name: "No group" }).getByRole("listitem")).toHaveText([/^Core/]);

  // Expand Push: its other routine follows in the user's order; collapse again.
  const pushList = page.getByRole("list", { name: "Push" });
  await expect(pushList.getByRole("listitem")).toHaveText([/^Push A/]);
  const more = page.getByRole("button", { name: "1 more routine in Push" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(pushList.getByRole("listitem")).toHaveText([/^Push A/, /^Push B/]);
  const less = page.getByRole("button", { name: "Show less of Push" });
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await less.click();
  await expect(pushList.getByRole("listitem")).toHaveText([/^Push A/]);
  await expect(page.getByRole("button", { name: "Start Push B" })).toHaveCount(0);
  await api.dispose();
});
