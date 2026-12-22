/**
 * M3 gate: analytics (use case 11). Weekly reps and volume across load types,
 * muscle-group volume (full credit: a three-group set counts in all three groups and once in the week total), PRs (including the finish
 * summary's callout) and the weekly-goal and muscle-group streaks. Arranged
 * through the API against a known fixture; checked on the screens.
 */
import { expect, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api } from "../support/stack";
import { addDays, browserToday, loggedWorkout, mondayOf, quickWorkout, reps } from "../support/workouts";

test("weekly reps and volume across load types, full-credit muscle-group volume and recent PRs", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench", ["Chest", "Shoulders", "Arms"]);
  const dips = await makeExercise(api, "Dips", "Chest", { load: "bodyweight" });
  const pull = await makeExercise(api, "Pull-up", "Back", { load: "assisted" });
  const plank = await makeExercise(api, "Plank", "Legs", { tracking: "duration" });
  const vb = await makeVariant(api, bench.variations[0].id, straight(2, 10, 135));
  const vd = await makeVariant(api, dips.variations[0].id, straight(2, 10, 0));
  const vp = await makeVariant(api, pull.variations[0].id, straight(1, 8, 50));
  const vk = await makeVariant(api, plank.variations[0].id, { style: "straight", sets: 1, target_seconds: 60 });
  const r = await makeRoutine(api, "Full A", [{ variant_id: vb.id }, { variant_id: vd.id }, { variant_id: vp.id }, { variant_id: vk.id }]);

  const today = await browserToday(page);
  // Last week: the baseline.
  await loggedWorkout(api, addDays(mondayOf(today), -5), r.id, [[reps(125, 10)], [reps(0, 10)], [reps(60, 8)], [[{ weight: 0, seconds: 45 }]]]);
  // This week:
  //  Bench 135 × 10 and × 8: 18 reps, 243,000 volume (hundredths × reps)
  //  Dips BW × 10 and BW + 25 × 8: 18 reps, volume from the added weight only: 20,000
  //  Pull-up assisted 50 × 8: 8 reps, no volume
  //  Plank 60s: no reps, no volume
  await loggedWorkout(api, today, r.id, [[reps(135, 10), reps(135, 8)], [reps(0, 10), reps(25, 8)], [reps(50, 8)], [[{ weight: 0, seconds: 60 }]]]);

  await page.goto("/analytics");
  await expect(page.getByRole("group", { name: "Volume this week" })).toContainText("2,630 lb");
  await expect(page.getByRole("group", { name: "Reps this week" })).toContainText("44");
  // Full credit: Bench (Chest, Shoulders, Arms) counts in all three, and once in the total above.
  // Chest also has the dips; Back the assisted pull-up (no volume), Legs the plank.
  const groups = page.getByRole("table", { name: "Volume by muscle group this week" });
  await expect(groups.getByRole("row", { name: /Chest/ })).toContainText("2,630 lb");
  await expect(groups.getByRole("row", { name: /Shoulders/ })).toContainText("2,430 lb");
  await expect(groups.getByRole("row", { name: /Arms/ })).toContainText("2,430 lb");
  await expect(groups.getByRole("row", { name: /Back/ })).toContainText("0 lb");
  await expect(groups.getByRole("row", { name: /Legs/ })).toContainText("0 lb");
  // The weekly lines carry the same totals as their last row.
  await expect(page.getByRole("table", { name: "Volume per week" }).getByRole("row").last()).toContainText("2,630");
  await expect(page.getByRole("table", { name: "Reps per week" }).getByRole("row").last()).toContainText("44");

  // PRs: heavier bench, less assistance, more BW reps; never one for the plank.
  const prs = page.getByRole("list", { name: "Recent PRs" });
  await expect(prs.getByRole("listitem", { name: /^Heaviest: Bench, 135 \(was 125\)/ })).toBeVisible();
  await expect(prs.getByRole("listitem", { name: /^Least assistance: Pull-up, Assist 50 \(was Assist 60\)/ })).toBeVisible();
  await expect(prs.getByRole("listitem", { name: /^Heaviest: Dips, BW \+ 25 \(was BW\)/ })).toBeVisible();
  await expect(prs.getByRole("listitem", { name: /Plank/ })).toHaveCount(0);

  // Today shows the same week.
  await page.goto("/");
  const numbers = page.getByLabel("This week's numbers");
  await expect(numbers).toContainText("2,630 lb");
  await expect(numbers).toContainText("44");
  await api.dispose();
});

test("a new PR is called out on the finish summary and survives a reload", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(1, 5, 185));
  const r = await makeRoutine(api, "Legs A", [{ variant_id: v.id }]);
  const today = await browserToday(page);
  await loggedWorkout(api, addDays(today, -7), r.id, [[reps(180, 5)]]);

  await page.goto("/");
  await page.getByRole("button", { name: "Start Legs A" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: /new PRs?$/ })).toBeVisible();
  const list = page.getByRole("list", { name: "New PRs" });
  await expect(list.getByRole("listitem", { name: "Heaviest: Back Squat, 185 (was 180)" })).toBeVisible();
  await expect(list.getByRole("listitem", { name: /^Best est\. 1RM: Back Squat, 215\.83 \(was 210\)/ })).toBeVisible();
  await expect(page.getByLabel("Totals")).toContainText("925 lb");
  await page.reload();
  await expect(page.getByRole("list", { name: "New PRs" }).getByRole("listitem", { name: "Heaviest: Back Squat, 185 (was 180)" })).toBeVisible();
  // And on Today's last workout.
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("link", { name: /^Last workout: Legs A · .* · 1 sets · 2 PRs$/ })).toBeVisible();
  await api.dispose();
});

test("weekly-goal and muscle-group streaks across weeks, a week below goal and the current week", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await api.json("PATCH", "/v1/settings", { weekly_goal: 2 });
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const row = await makeExercise(api, "Row", ["Back", "Arms", "Shoulders"]);
  const vs = await makeVariant(api, squat.variations[0].id, straight(1, 5, 185));
  const vr = await makeVariant(api, row.variations[0].id, straight(1, 10, 100));
  const legs = await makeRoutine(api, "Legs", [{ variant_id: vs.id }]);
  const back = await makeRoutine(api, "Back", [{ variant_id: vr.id }]);

  const today = await browserToday(page);
  const monday = mondayOf(today);
  /**
   * Finds a date in an earlier week.
   * @param n - How many weeks ago.
   * @param day - The day of that week, 0 for Monday.
   * @returns The date as YYYY-MM-DD.
   */
  const week = (n: number, day = 0) => addDays(monday, -7 * n + day);
  // Four weeks ago: one workout, below the goal of two. Then three weeks at goal.
  await quickWorkout(api, week(4), legs.id);
  for (const n of [3, 2, 1]) {
    await quickWorkout(api, week(n), legs.id);
    await quickWorkout(api, week(n, 2), back.id);
  }
  // This week: one workout so far, which neither counts nor breaks the streak.
  await quickWorkout(api, today, legs.id);

  await page.goto("/analytics");
  await expect(page.getByRole("group", { name: "Weekly goal streak" })).toContainText("3 weeks");
  await expect(page.getByRole("group", { name: "This week", exact: true })).toContainText("1 / 2");
  // Legs every week (five, this one included); Row's three groups the three weeks at goal, not yet this week.
  const streaks = page.getByRole("list", { name: "Muscle-group streaks" });
  await expect(streaks.getByRole("listitem", { name: "Legs: 5 weeks streak, trained this week" })).toBeVisible();
  await expect(streaks.getByRole("listitem", { name: "Back: 3 weeks streak" })).toBeVisible();
  await expect(streaks.getByRole("listitem", { name: "Arms: 3 weeks streak" })).toBeVisible();
  await expect(streaks.getByRole("listitem", { name: "Shoulders: 3 weeks streak" })).toBeVisible();
  // The goal line and the bars.
  await expect(page.getByText("Goal: 2 a week")).toBeVisible();
  const bars = page.getByRole("table", { name: "Workouts per week" }).getByRole("row");
  await expect(bars.last()).toContainText("1");

  // Reaching the goal this week extends the streak, on Analytics and on Today.
  await quickWorkout(api, today, back.id);
  await page.reload();
  await expect(page.getByRole("group", { name: "Weekly goal streak" })).toContainText("4 weeks");
  await page.goto("/");
  await expect(page.getByRole("region", { name: "This week" })).toContainText("4-week streak");
  await api.dispose();
});
