/**
 * M1 gate: routine groups and routines (use case 4) and their dates.
 */
import { expect, heading, test } from "../support/fixtures";
import { makeExercise, makeGroup, makeRoutine, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";

test("routine groups: add, rename, reorder and delete (routines move to No group)", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const v = await makeVariant(api, curl.variations[0].id, straight(3, 10, 30));
  await page.goto("/routines");
  for (const name of ["Push", "Pull"]) {
    await page.getByRole("button", { name: "New group" }).click();
    await page.getByRole("textbox", { name: "Group name" }).fill(name);
    await page.getByRole("button", { name: "Add group" }).click();
    await expect(page.getByRole("region", { name })).toBeVisible();
  }
  await page.getByRole("button", { name: "Pull group actions" }).click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Pull · 0");

  await page.getByRole("button", { name: "Push group actions" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "New name for Push" }).fill("Chest Day");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chest Day" })).toBeVisible();

  const groups = (await api.json("GET", "/v1/routine-groups")).items;
  const chest = groups.find((g: { name: string }) => g.name === "Chest Day");
  await makeRoutine(api, "Chest A", [{ variant_id: v.id }], chest.id);
  await page.reload();
  await page.getByRole("button", { name: "Chest Day group actions" }).click();
  await page.getByRole("menuitem", { name: "Delete group" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete group" }).click();
  await expect(page.getByRole("region", { name: "Chest Day" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "No group" })).toContainText("Chest A");
  await api.dispose();
});

test("build, reorder, move, duplicate and delete routines with the picker", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  await makeVariation(api, curl.id, "Incline bench", "Standard");
  await makeVariant(api, curl.variations[0].id, straight(3, 14, 25));
  const legs = await makeGroup(api, "Legs");
  const arms = await makeGroup(api, "Arms");

  // "+ Add" on a group prefills it; Save waits for an item.
  await page.goto("/routines");
  await page.getByRole("link", { name: "Add a Arms routine" }).click();
  await expect(page.getByLabel("Routine name")).toHaveValue("Arms A");
  const save = page.getByRole("button", { name: "Save routine" });
  await expect(save).toBeDisabled();

  /**
   * Opens the Add exercise dialog and picks an exercise.
   * @param exercise - Matches the exercise's button.
   * @returns A locator for the dialog, on its next step.
   */
  const pick = async (exercise: RegExp) => {
    await page.getByRole("button", { name: "Add exercise" }).click();
    const d = page.getByRole("dialog", { name: "Add exercise" });
    await d.getByRole("button", { name: exercise }).click();
    return d;
  };
  // An existing scheme.
  let d = await pick(/^Bicep Curl/);
  await d.getByRole("button", { name: "Add Bicep Curl · Standard · 3 × 14" }).click();
  // Other… adds a new variation (the add-variation sheet), then a new scheme for it.
  d = await pick(/^Bicep Curl/);
  await d.getByRole("button", { name: "Other…" }).click();
  const sheet = page.getByRole("dialog", { name: "Add a variation" });
  await sheet.getByLabel("New variation", { exact: true }).fill("Preacher");
  await sheet.getByRole("button", { name: "Add Preacher" }).click();
  await expect(sheet).toBeHidden();
  await d.getByRole("textbox", { name: "Target lb" }).fill("35");
  await d.getByRole("button", { name: "Add Bicep Curl · Preacher · new scheme" }).click();
  // New exercise from the picker.
  await page.getByRole("button", { name: "Add exercise" }).click();
  d = page.getByRole("dialog", { name: "Add exercise" });
  await d.getByRole("searchbox", { name: "Search exercises" }).fill("Cable Fly");
  await d.getByRole("button", { name: /New exercise/ }).click();
  const form = d.getByRole("form", { name: "New exercise" });
  await form.getByRole("button", { name: "Chest", exact: true }).click();
  await form.getByRole("textbox", { name: "Target lb" }).fill("20");
  await form.getByRole("button", { name: "Create & add to routine" }).click();

  await expect(page.getByRole("article")).toHaveCount(3);
  await page.getByRole("button", { name: "Move Cable Fly", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect(page.getByRole("article").nth(1)).toHaveAccessibleName("2. Cable Fly");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page).toHaveURL(/selected=/);
  const created = (await api.json("GET", "/v1/routines")).items[0];
  const detail = await api.json("GET", `/v1/routines/${created.id}`);
  expect(detail.group_id).toBe(arms.id);
  expect(detail.items.map((i: { variant: { display_name: string } }) => i.variant.display_name)).toEqual([
    "Bicep Curl · Standard",
    "Cable Fly",
    "Bicep Curl · Preacher",
  ]);

  // Move to Legs, duplicate, delete.
  await page.goto(`/routines/${created.id}`);
  await page.getByRole("combobox", { name: "Group" }).click();
  await page.getByRole("option", { name: "Legs" }).click();
  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);
  expect((await api.json("GET", `/v1/routines/${created.id}`)).group_id).toBe(legs.id);

  await page.getByRole("complementary", { name: "Selected routine" }).getByRole("button", { name: "Duplicate" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Arms B");
  await page.getByRole("dialog").getByRole("button", { name: "Duplicate" }).click();
  await expect(page.getByRole("region", { name: "Legs" })).toContainText("Arms B");
  const dup = (await api.json("GET", "/v1/routines")).items.find((r: { name: string }) => r.name === "Arms B");
  expect(dup.item_count).toBe(3);

  await page.goto(`/routines/${dup.id}`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete routine" }).click();
  await expect(heading(page)).toHaveText("Routines");
  expect((await api.get(`/v1/routines/${dup.id}`)).status()).toBe(404);
  await api.dispose();
});

test("modified changes on add, remove and reorder, not on rename or a target edit", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const a = await makeVariant(api, curl.variations[0].id, straight(3, 10, 30));
  const b = await makeVariant(api, curl.variations[0].id, straight(4, 8, 35));
  const r = await makeRoutine(api, "Arms A", [{ variant_id: a.id }, { variant_id: b.id }]);
  /**
   * Gets the routine's modified date, as the API gives it now.
   * @returns The timestamp.
   */
  const modified = async () => (await api.json("GET", `/v1/routines/${r.id}`)).updated_at as string;
  let last = await modified();

  // Rename and a target edit leave it.
  await page.goto(`/routines/${r.id}`);
  await page.getByLabel("Routine name").fill("Arms A · Heavy");
  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);
  await page.goto(`/routines/${r.id}`);
  const card = page.getByRole("article", { name: "1. Bicep Curl" });
  await card.getByRole("button", { name: /Edit target/ }).click();
  await card.getByRole("textbox", { name: "Target weight" }).fill("32.5");
  await card.getByRole("button", { name: "Save target" }).click();
  await expect(card).toContainText("@ 32.5");
  expect(await modified()).toBe(last);

  // Reorder, remove and add each change it.
  /**
   * Changes the routine in the editor, saves it and checks that its modified date moved on.
   * @param act - Makes the change.
   */
  const step = async (act: () => Promise<void>) => {
    await page.goto(`/routines/${r.id}`);
    await act();
    await page.getByRole("button", { name: "Save routine" }).click();
    await expect(page).toHaveURL(/selected=/);
    const now = await modified();
    expect(now > last).toBe(true);
    last = now;
  };
  await step(async () => {
    await page.getByRole("button", { name: /^Move Bicep Curl/ }).first().click();
    await page.getByRole("menuitem", { name: "Move down" }).click();
  });
  await step(() => page.getByRole("button", { name: "Remove Bicep Curl" }).first().click());
  await step(async () => {
    await page.getByRole("button", { name: "Add exercise" }).click();
    const d = page.getByRole("dialog", { name: "Add exercise" });
    await d.getByRole("button", { name: /^Bicep Curl/ }).click();
    await d.getByRole("radio", { name: /3 × 10/ }).click();
    await d.getByRole("button", { name: "Add Bicep Curl · 3 × 10" }).click();
  });
  // The list shows created and modified dates.
  await expect(page.getByRole("button", { name: /^Arms A · Heavy/ })).toContainText(/Created \w+ \d+ · Modified \w+ \d+/);
  await api.dispose();
});

test("routines on a phone: rows open the editor @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const v = await makeVariant(api, curl.variations[0].id, straight(3, 10, 30));
  const r = await makeRoutine(api, "Arms A", [{ variant_id: v.id }]);
  await page.goto("/routines");
  await page.getByRole("button", { name: /^Arms A/ }).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${r.id}$`));
  await expect(page.getByRole("article", { name: "1. Bicep Curl" })).toBeVisible();
  await api.dispose();
});
