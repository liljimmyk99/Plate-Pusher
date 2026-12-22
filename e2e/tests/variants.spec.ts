/**
 * M1 gate: variants by scheme (use cases 4 and 16). 3 × 14 in one routine and
 * 4 × 10 in another are two variants; the same scheme in two variations is
 * two variants; changing a routine's scheme switches variant and leaves the
 * old one as it was.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { makeExercise, makeGroup, makeVariation } from "../support/library";
import { Api } from "../support/stack";

/**
 * Adds an exercise to the open routine with a new straight scheme.
 * @param page - The page showing the routine editor.
 * @param exercise - The exercise's name.
 * @param variation - The variation's name.
 * @param sets - The number of sets to type.
 * @param reps - The reps to type.
 * @param lb - The target weight in pounds to type.
 */
async function addNewScheme(page: Page, exercise: string, variation: string, sets: string, reps: string, lb: string) {
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dialog = page.getByRole("dialog", { name: "Add exercise" });
  await dialog.getByRole("button", { name: new RegExp(`^${exercise}`) }).click();
  await dialog.getByRole("radio", { name: variation }).click();
  await dialog.getByRole("radio", { name: "New scheme" }).click();
  await dialog.getByRole("textbox", { name: "Sets" }).fill(sets);
  await dialog.getByRole("textbox", { name: "Reps" }).fill(reps);
  await dialog.getByRole("textbox", { name: "Target lb" }).fill(lb);
  await dialog.getByRole("button", { name: `Add ${exercise} · ${variation} · new scheme` }).click();
}

/**
 * Creates a routine in the editor and saves it.
 * @param page - The signed-in page.
 * @param groupId - The id of the routine group it goes in.
 * @param name - The routine's name.
 * @param build - Adds its items.
 */
async function newRoutine(page: Page, groupId: string, name: string, build: () => Promise<void>) {
  await page.goto(`/routines/new?group=${groupId}`);
  await page.getByLabel("Routine name").fill(name);
  await build();
  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);
}

test("each scheme and each variation is its own variant; changing a scheme switches variant", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  await makeVariation(api, curl.id, "Incline bench", "Standard");
  const arms = await makeGroup(api, "Arms");

  await newRoutine(page, arms.id, "Arms A", () => addNewScheme(page, "Bicep Curl", "Standard", "3", "14", "25"));
  await newRoutine(page, arms.id, "Arms B", async () => {
    await addNewScheme(page, "Bicep Curl", "Standard", "4", "10", "30");
    await addNewScheme(page, "Bicep Curl", "Incline bench", "3", "14", "20");
  });
  let variants = (await api.json("GET", `/v1/variants?exercise_id=${curl.id}`)).items;
  /**
   * Sums a variant up in one line, to compare lists of them.
   * @param v - The variant, as the API gives it.
   * @returns Its variation, scheme and target weight.
   */
  const key = (v: { shown_variation_name: string; scheme_key: string; target_weight: number }) => `${v.shown_variation_name} ${v.scheme_key} ${v.target_weight}`;
  expect(variants.map(key).sort()).toEqual(["Incline bench 3x14 2000", "Standard 3x14 2500", "Standard 4x10 3000"]);

  // Picking an existing scheme reuses it.
  const routines = (await api.json("GET", "/v1/routines")).items;
  const armsA = routines.find((r: { name: string }) => r.name === "Arms A");
  await page.goto(`/routines/${armsA.id}`);
  await page.getByRole("button", { name: "Change scheme for Bicep Curl" }).click();
  const change = page.getByRole("dialog", { name: "Change Bicep Curl" });
  await change.getByRole("radio", { name: /4 × 10 @ 30/ }).click();
  await change.getByRole("button", { name: "Add Bicep Curl · Standard · 4 × 10" }).click();
  await expect(page.getByRole("article", { name: "1. Bicep Curl" })).toContainText("4 × 10 @ 30");
  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);

  variants = (await api.json("GET", `/v1/variants?exercise_id=${curl.id}`)).items;
  expect(variants).toHaveLength(3); // no duplicate
  const old = variants.find((v: { scheme_key: string; shown_variation_name: string }) => v.scheme_key === "3x14" && v.shown_variation_name === "Standard");
  expect(old.target_weight).toBe(2500);
  expect(old.used_by).toEqual([]);
  const a = await api.json("GET", `/v1/routines/${armsA.id}`);
  expect(a.items[0].variant.scheme_key).toBe("4x10");
  await api.dispose();
});
