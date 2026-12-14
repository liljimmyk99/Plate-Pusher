/**
 * M2 gate: logging on a phone (use case 6). One-tap Done, the weight step,
 * shorthand, planned and unplanned drops, superset rounds with a drop-set
 * member, resume after reload, and a failed save with Retry.
 */
import { expect, signIn, test } from "../support/fixtures";
import { drop, makeExercise, makeRoutine, makeSuperset, makeVariant, straight } from "../support/library";
import { Api, BASE_URL } from "../support/stack";

test("log a full routine with one-tap Done; the weight stepper follows the weight step setting @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench Press", "Chest", { notes: "Shoulder blades back" });
  const row = await makeExercise(api, "Cable Row", "Back");
  const vb = await makeVariant(api, bench.variations[0].id, straight(2, 10, 135));
  const vr = await makeVariant(api, row.variations[0].id, straight(2, 12, 100));
  const r = await makeRoutine(api, "Push A", [{ variant_id: vb.id }, { variant_id: vr.id }]);
  const before = await api.json("GET", `/v1/routines/${r.id}`);

  // Weight step 2.5 lb, chosen in Settings on this device.
  await page.goto("/settings/preferences");
  await page.getByRole("radio", { name: "2.5 lb" }).click();
  await page.goto("/");
  await page.getByRole("button", { name: "Start Push A" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Push A");
  await expect(page.getByRole("heading", { name: "Bench Press" })).toBeVisible();
  await expect(page.getByText("2 × 10 @ 135")).toBeVisible();
  await page.getByText("How to").click();
  await expect(page.getByText("Shoulder blades back")).toBeVisible();

  await page.getByRole("button", { name: "More weight, set 1" }).click();
  await expect(page.getByLabel("lb, set 1", { exact: true })).toHaveValue("137.5");
  await page.getByRole("button", { name: "Less weight, set 1" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: 135 × 10" })).toBeVisible();
  await page.getByRole("button", { name: "Done, set 2" }).click();
  await expect(page.getByRole("listitem", { name: "Set 2 done: 135 × 10" })).toBeVisible();
  // Set controls are at least 48px tall.
  await page.getByRole("button", { name: "Next entry" }).click();
  const done = page.getByRole("button", { name: "Done, set 1" });
  expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await done.click();
  await page.getByRole("button", { name: "Done, set 2" }).click();
  await expect(page.getByRole("listitem", { name: "Set 2 done: 100 × 12" })).toBeVisible();

  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Workout done")).toBeVisible();
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");

  const history = await api.json("GET", "/v1/workouts");
  expect(history.items).toHaveLength(1);
  const w = await api.json("GET", `/v1/workouts/${history.items[0].id}`);
  expect(w.entries.map((e: any) => e.sets.length)).toEqual([2, 2]);
  expect(w.entries[0].sets[0].segments[0]).toMatchObject({ weight: 13500, reps: 10 });
  // Logging never changes the routine's modified date.
  expect((await api.json("GET", `/v1/routines/${r.id}`)).updated_at).toBe(before.updated_at);
  await api.dispose();
});

test("shorthand, a planned drop, an unplanned drop, and superset rounds with a drop-set member @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const press = await makeExercise(api, "Overhead Press", "Shoulders");
  const fly = await makeExercise(api, "Cable Fly", "Chest");
  const curl = await makeExercise(api, "Bicep Curl");
  const push = await makeExercise(api, "Tricep Pushdown");
  const vp = await makeVariant(api, press.variations[0].id, straight(3, 8, 75));
  const vf = await makeVariant(api, fly.variations[0].id, drop([12, 50], [10, 40]));
  const ss = await makeSuperset(api, [
    { variationId: curl.variations[0].id, scheme: straight(2, 12, 30) },
    { variationId: push.variations[0].id, scheme: drop([12, 60], [10, 50]) },
  ]);
  await makeRoutine(api, "Mixed", [{ variant_id: vp.id }, { variant_id: vf.id }, { superset_id: ss.id }]);
  await page.goto("/");
  await page.getByRole("button", { name: "Start Mixed" }).click();
  await expect(page.getByRole("heading", { name: "Overhead Press" })).toBeVisible();

  // Shorthand: straight sets, then each drop form (rising steps too).
  const shorthand = page.getByLabel("Shorthand");
  for (const [text, set] of [
    ["2x8 @75", "Set 2 done: 75 × 8"],
    ["10@80 > 8@70 > 6@60", "Set 3 done: 10@80 > 8@70 > 6@60"],
    ["8 @70>60", "Set 4 done: 8@70 > 8@60"],
    ["@60 8>6", "Set 5 done: 8@60 > 6@60"],
    ["6@60 > 8@70", "Set 6 done: 6@60 > 8@70"],
  ] as const) {
    await shorthand.fill(text);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("listitem", { name: set })).toBeVisible();
  }
  await shorthand.fill("3x");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Can't read that shorthand");

  // An unplanned drop on a straight set.
  await shorthand.fill("");
  await page.getByRole("button", { name: "+ Add set" }).click();
  await page.getByRole("button", { name: "↓ Add drop" }).click();
  await page.getByRole("button", { name: /^Done, set/ }).first().click();
  await expect(page.getByRole("listitem", { name: /done: 8@75 > 8@70$/ })).toBeVisible();

  // A planned drop set, prefilled with its steps.
  await page.getByRole("button", { name: "Next entry" }).click();
  await expect(page.getByLabel("lb, set 1 step 2", { exact: true })).toHaveValue("40");
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: 12@50 > 10@40" })).toBeVisible();

  // Superset rounds: A then B (a drop), then round 2 opens.
  await page.getByRole("button", { name: "Next entry" }).click();
  await expect(page.getByText("Round 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Done, A, set 1" }).click();
  await page.getByRole("button", { name: "Done, B, set 1" }).click();
  await expect(page.getByText("Round 2 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Done, A, set 2" }).click();
  await page.getByRole("button", { name: "Done, B, set 2" }).click();

  const w = (await api.json("GET", "/v1/workouts/current")).workout;
  const [e1, e2, e3] = w.entries;
  expect(e1.sets).toHaveLength(7);
  expect(e1.sets[2].segments.map((s: any) => s.weight)).toEqual([8000, 7000, 6000]);
  expect(e1.sets[5].segments.map((s: any) => s.weight)).toEqual([6000, 7000]);
  expect(e2.sets[0].segments).toEqual([{ weight: 5000, reps: 12, seconds: null, to_failure: false }, { weight: 4000, reps: 10, seconds: null, to_failure: false }]);
  expect(e3.sets.map((s: any) => s.round_number)).toEqual([1, 1, 2, 2]);
  expect(e3.sets[1].segments).toHaveLength(2);
  await api.dispose();
});

test("reloading mid-workout resumes it; a failed save shows Retry and never logs twice @phone", async ({ signedIn: page, account, browser }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(3, 5, 185));
  await makeRoutine(api, "Legs A", [{ variant_id: v.id }]);
  await page.goto("/");
  await page.getByRole("button", { name: "Start Legs A" }).click();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: 185 × 5" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("listitem", { name: "Set 1 done: 185 × 5" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Done, set 2" })).toBeVisible();

  // The next save fails once: the set stays on screen with Retry.
  let failed = false;
  await page.route("**/v1/workouts/*/entries/*/sets", async (route) => {
    if (!failed && route.request().method() === "POST") {
      failed = true;
      await route.abort("failed");
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Done, set 2" }).click();
  await expect(page.getByText(/^Not saved:/)).toBeVisible();
  await page.getByRole("button", { name: "Retry set 2" }).click();
  await expect(page.getByRole("listitem", { name: "Set 2 done: 185 × 5" })).toBeVisible();
  const w = (await api.json("GET", "/v1/workouts/current")).workout;
  expect(w.entries[0].sets).toHaveLength(2);

  // Another device (a fresh browser context) resumes the same workout.
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: BASE_URL });
  const other = await ctx.newPage();
  await signIn(other, account);
  await expect(other.getByRole("region", { name: "Workout in progress" })).toBeVisible();
  await other.getByRole("link", { name: "Resume workout" }).click();
  await expect(other.getByRole("listitem", { name: "Set 2 done: 185 × 5" })).toBeVisible();
  await ctx.close();
  await api.dispose();
});
