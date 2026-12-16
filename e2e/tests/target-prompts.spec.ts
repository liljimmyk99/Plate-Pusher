/**
 * M2 gate: target prompts (use case 9), straight and drop. Update changes
 * the target, Keep doesn't; the logged weights are kept either way.
 */
import { expect, test } from "../support/fixtures";
import { drop, makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api } from "../support/stack";

test("straight and drop prompts: Update changes the target, Keep doesn't, logged weights stay @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench Press", "Chest");
  const row = await makeExercise(api, "Cable Row", "Back");
  const fly = await makeExercise(api, "Cable Fly", "Chest");
  const vb = await makeVariant(api, bench.variations[0].id, straight(1, 10, 135));
  const vr = await makeVariant(api, row.variations[0].id, straight(1, 12, 100));
  const vf = await makeVariant(api, fly.variations[0].id, drop([12, 50], [10, 40]));
  const other = await makeRoutine(api, "Push B", [{ variant_id: vb.id }]);
  await makeRoutine(api, "Push A", [{ variant_id: vb.id }, { variant_id: vr.id }, { variant_id: vf.id }]);

  await page.goto("/");
  // Push B is the one shown first (never done, earlier in the user's order).
  await page.getByRole("button", { name: "1 more routine in No group" }).click();
  await page.getByRole("button", { name: "Start Push A" }).click();
  // Straight: heavier than planned → Update.
  await page.getByRole("button", { name: "More weight, set 1" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  const p1 = page.getByRole("region", { name: "Target prompt, Bench Press" });
  await expect(p1.getByText("Update target to 140?")).toBeVisible();
  await p1.getByRole("button", { name: "Update" }).click();
  await expect(p1).toBeHidden();

  // Straight: lighter → Keep 100.
  await page.getByRole("button", { name: "Next entry" }).click();
  await page.getByRole("button", { name: "Less weight, set 1" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  const p2 = page.getByRole("region", { name: "Target prompt, Cable Row" });
  await p2.getByRole("button", { name: "Keep 100" }).click();
  await expect(p2).toBeHidden();

  // Drop: steps side by side → Update target.
  await page.getByRole("button", { name: "Next entry" }).click();
  await page.getByLabel("lb, set 1 step 2", { exact: true }).fill("45");
  await page.getByRole("button", { name: "Done, set 1" }).click();
  const p3 = page.getByRole("region", { name: "Target prompt, Cable Fly" });
  await expect(p3.getByRole("list", { name: "Cable Fly lifted steps" })).toContainText("45");
  await p3.getByRole("button", { name: "Update target" }).click();
  await expect(p3).toBeHidden();

  expect((await api.json("GET", `/v1/variants/${vb.id}`)).target_weight).toBe(14000);
  expect((await api.json("GET", `/v1/variants/${vr.id}`)).target_weight).toBe(10000);
  expect((await api.json("GET", `/v1/variants/${vf.id}`)).steps.map((s: any) => s.target_weight)).toEqual([5000, 4500]);
  // Update shows in every routine using the variant.
  await page.goto(`/routines/${other.id}`);
  await expect(page.getByRole("article", { name: "1. Bench Press" })).toContainText("1 × 10 @ 140");
  // The logged weights are as lifted.
  const w = (await api.json("GET", "/v1/workouts/current")).workout;
  expect(w.entries.map((e: any) => e.sets[0].segments.map((s: any) => s.weight))).toEqual([[14000], [9500], [5000, 4500]]);
  await api.dispose();
});

test("unanswered prompts are listed on the finish summary @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(2, 5, 185));
  await makeRoutine(api, "Legs A", [{ variant_id: v.id }]);
  await page.goto("/");
  await page.getByRole("button", { name: "Start Legs A" }).click();
  await page.getByRole("button", { name: "More weight, set 1" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  // Not finished yet (1 of 2 sets): no prompt mid-entry.
  await expect(page.getByRole("region", { name: /Target prompt/ })).toBeHidden();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "1 target to review" })).toBeVisible();
  await page.getByRole("region", { name: "Target prompt, Back Squat" }).getByRole("button", { name: "Keep 185" }).click();
  await expect(page.getByRole("heading", { name: "1 target to review" })).toBeHidden();
  expect((await api.json("GET", `/v1/variants/${v.id}`)).target_weight).toBe(18500);
  await api.dispose();
});
