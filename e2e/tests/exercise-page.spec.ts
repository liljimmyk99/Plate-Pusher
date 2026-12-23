/**
 * M3 gate: the exercise page's trends (use case 16). Every variant listed and
 * grouped (by variation, drop, in supersets) with its own trend; the overview
 * across variations with est. 1RM and PRs per variation; a variant's progression with its target as a step line;
 * comparing two variants; the phone's separate variant view.
 */
import { expect, openVariationRow, test } from "../support/fixtures";
import { drop, makeExercise, makeRoutine, makeSuperset, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";
import { addDays, browserToday, finishWorkout, logSet, loggedWorkout, reps, startWorkout } from "../support/workouts";

/**
 * Creates a Curl with two variations, a superset, three routines and five finished workouts over
 * the last three weeks.
 * @param api - The user's API client.
 * @param today - The browser's local date, YYYY-MM-DD.
 * @returns The Curl exercise and its three isolated variants.
 */
async function arrange(api: Api, today: string) {
  const curl = await makeExercise(api, "Curl", "Arms");
  const push = await makeExercise(api, "Pushdown", "Arms");
  const std = curl.variations[0].id;
  const inc = (await makeVariation(api, curl.id, "Incline", "Standard")).id;
  const v310 = await makeVariant(api, std, straight(3, 10, 25));
  const v312 = await makeVariant(api, std, straight(3, 12, 20));
  const vDrop = await makeVariant(api, inc, drop([10, 30], [8, 20]));
  const ss = await makeSuperset(api, [
    { variationId: std, scheme: straight(1, 12, 20) },
    { variationId: push.variations[0].id, scheme: straight(1, 12, 40) },
  ]);
  const a = await makeRoutine(api, "Arms A", [{ variant_id: v310.id }, { variant_id: vDrop.id }]);
  const b = await makeRoutine(api, "Arms B", [{ variant_id: v312.id }]);
  const c = await makeRoutine(api, "Arms C", [{ superset_id: ss.id }]);

  // Three Arms A workouts, heavier each time; the 3 × 10 target moves to 35 before the third.
  await loggedWorkout(api, addDays(today, -21), a.id, [[reps(25, 10), reps(25, 10)], [[{ weight: 3000, reps: 10 }, { weight: 2000, reps: 8 }]]]);
  await loggedWorkout(api, addDays(today, -14), a.id, [[reps(30, 10), reps(30, 9)], [[{ weight: 3200, reps: 10 }, { weight: 2200, reps: 8 }]]]);
  await api.json("PATCH", `/v1/variants/${v310.id}`, { target_weight: 3500 });
  await loggedWorkout(api, addDays(today, -7), a.id, [[reps(35, 10), reps(35, 8)], [[{ weight: 3500, reps: 10 }, { weight: 2500, reps: 8 }]]]);
  await loggedWorkout(api, addDays(today, -10), b.id, [[reps(20, 12), reps(22.5, 12)]]);
  // The superset, one round.
  const w = await startWorkout(api, addDays(today, -3), c.id);
  const [m1, m2] = ss.members.map((m: any) => m.variant.id);
  await logSet(api, w.id, w.entries[0].id, [{ weight: 2000, reps: 12 }], { variant_id: m1, round_number: 1 });
  await logSet(api, w.id, w.entries[0].id, [{ weight: 4000, reps: 12 }], { variant_id: m2, round_number: 1 });
  await finishWorkout(api, w.id);
  return { curl, v310, v312, vDrop };
}

test("every variant grouped with its own trend, the overview, a variant's progression and comparing two", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const today = await browserToday(page);
  const { curl, v310 } = await arrange(api, today);

  await page.goto(`/exercises/${curl.id}`);
  // The overview covers every variation, with no est. 1RM: that is per variation, in each row.
  const overview = page.getByRole("region", { name: "This week · all variations" });
  await expect(overview.getByRole("group", { name: "Reps" })).toBeVisible();
  await expect(overview).not.toContainText("1RM per workout");

  // Grouped by variation, each with its own est. 1RM and PRs, and each variant with its own best and trend.
  // Standard, done most recently, starts open.
  const standard = page.getByRole("group", { name: "Variation Standard" });
  await expect(standard.locator("button[aria-expanded]").first()).toHaveAttribute("aria-expanded", "true");
  await expect(standard.locator("button[aria-expanded]").first()).toContainText("46.66"); // 35 × 10: 3500 × 40 / 30
  await expect(standard.getByRole("list", { name: "Standard PRs" })).toBeVisible();
  const c310 = standard.getByRole("article", { name: "Standard 3 × 10" });
  await expect(c310).toContainText("Best 35 · est. 1RM 46.66");
  await expect(c310.getByRole("img", { name: "Working weight: 25 to 35 over the last 3 workouts" })).toBeVisible();
  await expect(standard.getByRole("article", { name: "Standard 3 × 12" })).toContainText("Best 22.5");
  const dropCard = (await openVariationRow(page, "Incline")).getByRole("article", { name: "Incline 10 → 8" });
  await expect(dropCard.getByRole("img", { name: "Working weight: 30 to 35 over the last 3 workouts" })).toBeVisible();
  const inSuperset = page.getByRole("article", { name: "Standard 1 × 12" }).filter({ hasText: "with Pushdown" });
  await expect(inSuperset.getByRole("img", { name: "Working weight: 20, one workout" })).toBeVisible();

  // A variant's progression: working weight, the target as a step line (25, 25, then 35), e1RM; and its history.
  await c310.getByRole("link", { name: "Progression of Standard 3 × 10" }).click();
  await expect(page).toHaveURL(new RegExp(`/exercises/${curl.id}/variants/${v310.id}$`));
  const detail = page.getByRole("region", { name: "Curl · Standard 3 × 10" });
  const table = detail.getByRole("table", { name: "Curl · Standard 3 × 10: progression" });
  await expect(table.getByRole("columnheader")).toHaveText(["Date", "Working weight", "Target", "Est. 1RM"]);
  const rows = table.getByRole("row");
  await expect(rows.nth(1).getByRole("cell")).toHaveText(["25", "25", "33.33"]);
  await expect(rows.nth(2).getByRole("cell")).toHaveText(["30", "25", "40"]);
  await expect(rows.nth(3).getByRole("cell")).toHaveText(["35", "35", "46.66"]);
  await expect(detail.getByRole("img", { name: "Curl · Standard 3 × 10: progression" })).toBeVisible();
  const history = detail.getByRole("list", { name: "Standard 3 × 10 history" });
  await expect(history.getByRole("listitem")).toHaveCount(3);
  await expect(history.getByRole("listitem").first()).toContainText("35 × 10, 35 × 8");

  // Compare with 3 × 12 on one chart, by date.
  await detail.getByRole("checkbox", { name: "Standard 3 × 12" }).check();
  const compare = detail.getByRole("table", { name: "Curl: working weight of 2 variants" });
  await expect(compare.getByRole("columnheader")).toHaveText(["Date", "Standard 3 × 10", "Standard 3 × 12"]);
  await expect(compare.getByRole("row")).toHaveCount(5); // four dates

  // A drop variant: one line per step.
  await page.goto(`/exercises/${curl.id}`);
  await openVariationRow(page, "Incline");
  await dropCard.getByRole("link", { name: "Progression of Incline 10 → 8" }).click();
  const dropTable = page.getByRole("table", { name: "Curl · Incline 10 → 8: progression" });
  await expect(dropTable.getByRole("columnheader")).toHaveText(["Date", "Step 1", "Step 2", "Target (step 1)", "Est. 1RM"]);
  await expect(dropTable.getByRole("row").nth(3).getByRole("cell")).toHaveText(["35", "25", "30", "46.66"]);
  await api.dispose();
});

test("on a phone a variant opens as its own view with a way back @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const today = await browserToday(page);
  const { curl, v310 } = await arrange(api, today);
  await page.goto(`/exercises/${curl.id}/variants/${v310.id}`);
  const detail = page.getByRole("region", { name: "Curl · Standard 3 × 10" });
  await expect(detail.getByRole("img", { name: "Curl · Standard 3 × 10: progression" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Variations", exact: true })).toBeHidden();
  await detail.getByRole("link", { name: "Back, close variant" }).click();
  await expect(page.getByRole("heading", { name: "Variations", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Curl · Standard 3 × 10" })).toHaveCount(0);
  await api.dispose();
});
