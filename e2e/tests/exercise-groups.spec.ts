/**
 * M7 gate: exercises as group titles (root AGENTS.md §5, §10 "Exercises are
 * group titles"). A new exercise has one unnamed variation and no variation
 * step or label; adding a second names both, and the display name shows in
 * routines and logging; archiving down to one hides the name and restoring
 * brings it back; Weighted and Assisted variations of one exercise log and
 * show PRs in their own terms.
 */
import { expect, heading, openVariationRow as openRow, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";
import { addDays, browserToday, loggedWorkout, reps } from "../support/workouts";

test("a new exercise has no variation step or label; a second names both and shows in routines and logging", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  // Created on the screen: one unnamed variation, no variation rows.
  await page.goto("/exercises");
  await page.getByRole("button", { name: "New exercise" }).first().click();
  const create = page.getByRole("dialog", { name: "New exercise" });
  await create.getByLabel("Name").fill("Hammer Curl");
  await create.getByRole("button", { name: "Arms", exact: true }).click();
  await create.getByRole("button", { name: "Create exercise" }).click();
  await expect(heading(page)).toHaveText("Hammer Curl");
  await expect(page.getByRole("heading", { name: "Variants", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: /^Variation / })).toHaveCount(0);
  const curl = (await api.json("GET", "/v1/exercises")).items.find((e: { name: string }) => e.name === "Hammer Curl");
  expect(curl.variations).toMatchObject([{ name: null, display_name: "Hammer Curl" }]);
  await makeVariant(api, curl.variations[0].id, straight(3, 10, 30));

  // The picker skips the variation step and the routine shows no label.
  await page.goto("/routines/new");
  await page.getByLabel("Routine name").fill("Arms A");
  await page.getByRole("button", { name: "Add exercise" }).click();
  const pick = page.getByRole("dialog", { name: "Add exercise" });
  await pick.getByRole("button", { name: /^Hammer Curl/ }).click();
  await expect(pick.getByText("1 · Which variation?")).toHaveCount(0);
  await pick.getByRole("button", { name: "Add Hammer Curl · 3 × 10" }).click();
  await expect(page.getByRole("article")).toHaveAccessibleName("1. Hammer Curl");
  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);
  const routine = (await api.json("GET", "/v1/routines")).items[0];

  // Adding a second variation names the first one too.
  await page.goto(`/exercises/${curl.id}`);
  await page.getByRole("button", { name: /^Add variation/ }).click();
  const add = page.getByRole("dialog", { name: "Add a variation" });
  await add.getByLabel(/^Existing variation/).fill("Standing");
  await add.getByLabel("New variation", { exact: true }).fill("Incline");
  await expect(add.getByRole("group", { name: "You'll see" })).toContainText("Hammer Curl · Standing");
  await expect(add.getByRole("group", { name: "You'll see" })).toContainText("Hammer Curl · Incline");
  await add.getByRole("button", { name: "Add Incline" }).click();
  await expect(page.getByRole("group", { name: "Variation Standing" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Variation Incline" })).toBeVisible();

  // The display name in the routine and while logging.
  await page.goto(`/routines/${routine.id}`);
  await expect(page.getByRole("article")).toHaveAccessibleName("1. Hammer Curl · Standing");
  await page.goto("/");
  await page.getByRole("button", { name: "Start Arms A" }).click();
  await expect(page.getByRole("heading", { name: "Hammer Curl" })).toBeVisible();
  await expect(page.getByText("Standing", { exact: true })).toBeVisible();
  await api.dispose();
});

test("archiving down to one variation hides its name; restoring brings it back", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Hammer Curl");
  await makeVariation(api, curl.id, "Incline", "Standing");
  const v = await makeVariant(api, curl.variations[0].id, straight(3, 10, 30));
  const routine = await makeRoutine(api, "Arms A", [{ variant_id: v.id }]);
  /**
   * Gets the variant's display name, as the API gives it now.
   * @returns The name.
   */
  const shown = async () => (await api.json("GET", `/v1/variants/${v.id}`)).display_name;
  expect(await shown()).toBe("Hammer Curl · Standing");

  await page.goto(`/exercises/${curl.id}`);
  const incline = await openRow(page, "Incline");
  await incline.getByRole("button", { name: "Edit Incline" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Archive Incline?" });
  await expect(confirm).toContainText("Hammer Curl · Standing → Hammer Curl");
  await confirm.getByRole("button", { name: "Archive Incline" }).click();
  await expect(page.getByRole("group", { name: "Variation Incline" })).toHaveCount(0);
  await expect.poll(shown).toBe("Hammer Curl");
  await page.goto(`/routines/${routine.id}`);
  await expect(page.getByRole("article")).toHaveAccessibleName("1. Hammer Curl");

  await page.goto(`/exercises/${curl.id}`);
  await page.getByRole("checkbox", { name: "Show archived" }).click();
  await (await openRow(page, "Incline")).getByRole("button", { name: "Edit Incline" }).click();
  await page.getByRole("menuitem", { name: "Unarchive" }).click();
  await expect.poll(shown).toBe("Hammer Curl · Standing");
  await page.goto(`/routines/${routine.id}`);
  await expect(page.getByRole("article")).toHaveAccessibleName("1. Hammer Curl · Standing");
  await api.dispose();
});

test("Weighted and Assisted variations of one exercise log and show PRs in their own terms", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const dips = await makeExercise(api, "Dips", "Chest", { load: "bodyweight" });
  const assisted = await makeVariation(api, dips.id, "Machine Assisted", "Weighted", { load: "assisted" });
  const vw = await makeVariant(api, dips.variations[0].id, straight(1, 8, 35));
  const va = await makeVariant(api, assisted.id, straight(1, 10, 30));
  const r = await makeRoutine(api, "Dip day", [{ variant_id: vw.id }, { variant_id: va.id }]);
  const today = await browserToday(page);
  await loggedWorkout(api, addDays(today, -7), r.id, [[reps(25, 8)], [reps(40, 10)]]);

  // Log the session on the screen, as planned.
  await page.goto("/");
  await page.getByRole("button", { name: "Start Dip day" }).click();
  await expect(page.getByText("Weighted", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: BW + 35 × 8" })).toBeVisible();
  await page.getByRole("button", { name: "Next entry" }).click();
  await expect(page.getByText("Machine Assisted", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: Assist 30 × 10" })).toBeVisible();
  await page.getByRole("button", { name: "Finish" }).click();

  // Each variation's PRs, named by its display name and in its load type.
  const prs = page.getByRole("list", { name: "New PRs" });
  await expect(prs.getByRole("listitem", { name: /^Heaviest: Dips · Weighted, BW \+ 35 \(was BW \+ 25\)/ }).first()).toBeVisible();
  await expect(prs.getByRole("listitem", { name: /^Least assistance: Dips · Machine Assisted, Assist 30 \(was Assist 40\)/ }).first()).toBeVisible();
  await expect(prs.getByRole("listitem", { name: /Machine Assisted.*1RM|1RM.*Machine Assisted/ })).toHaveCount(0);

  // The exercise page keeps them apart: an est. 1RM for Weighted, none for Assisted.
  await page.goto(`/exercises/${dips.id}`);
  const weighted = page.getByRole("group", { name: "Variation Weighted" });
  const machine = page.getByRole("group", { name: "Variation Machine Assisted" });
  await expect(weighted).toContainText("est. 1RM");
  await expect(weighted).toContainText("PR BW + 35");
  await expect(machine).toContainText("no 1RM");
  await expect(machine).toContainText("PR Assist 30");
  await api.dispose();
});
