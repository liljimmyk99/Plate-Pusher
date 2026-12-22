/**
 * M1 gate: shared targets (use case 5) and independence of variants.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { drop, makeExercise, makeRoutine, makeSuperset, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";

/**
 * Edits a variant's target weights on its card and saves them.
 * @param page - The page showing the card. Unused: `article` finds everything.
 * @param article - The variant's card.
 * @param weights - The new target in pounds, or one per drop step.
 */
async function editTarget(page: Page, article: ReturnType<Page["getByRole"]>, weights: string[]) {
  await article.getByRole("button", { name: /Edit target/ }).click();
  const boxes = article.getByRole("textbox", { name: /Target weight/ });
  for (const [i, w] of weights.entries()) await boxes.nth(i).fill(w);
  await article.getByRole("button", { name: "Save target" }).click();
}

test("changing a target once shows in every routine using that variant, and nowhere else", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const shared = await makeVariant(api, curl.variations[0].id, straight(3, 12, 30));
  const other = await makeVariant(api, curl.variations[0].id, straight(4, 10, 35));
  const a = await makeRoutine(api, "Arms A", [{ variant_id: shared.id }]);
  const b = await makeRoutine(api, "Arms B", [{ variant_id: shared.id }, { variant_id: other.id }]);

  await page.goto(`/routines/${a.id}`);
  const card = page.getByRole("article", { name: "1. Bicep Curl" });
  await expect(card).toContainText("Shared target · also in Arms B");
  await card.getByRole("button", { name: /Edit target/ }).click();
  await card.getByRole("textbox", { name: "Target weight" }).fill("32.5");
  await card.getByRole("button", { name: "Save target" }).click();
  await expect(card).toContainText("3 × 12 @ 32.5");

  await page.goto(`/routines/${b.id}`);
  await expect(page.getByRole("article", { name: "1. Bicep Curl" })).toContainText("3 × 12 @ 32.5");
  await expect(page.getByRole("article", { name: "2. Bicep Curl" })).toContainText("4 × 10 @ 35");
  expect((await api.json("GET", `/v1/variants/${other.id}`)).target_weight).toBe(3500);
  await api.dispose();
});

test("straight, drop and superset targets are independent; one exercise is straight in one routine and a drop in another", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const push = await makeExercise(api, "Tricep Pushdown");
  const v = curl.variations[0].id;
  const st = await makeVariant(api, v, straight(3, 10, 30));
  const dr = await makeVariant(api, v, drop([10, 30], [8, 25], [6, 20]));
  const ss = await makeSuperset(api, [
    { variationId: v, scheme: straight(3, 10, 30) },
    { variationId: push.variations[0].id, scheme: straight(3, 10, 50) },
  ]);
  await makeRoutine(api, "Straight day", [{ variant_id: st.id }]);
  await makeRoutine(api, "Drop day", [{ variant_id: dr.id }, { superset_id: ss.id }]);

  await page.goto(`/exercises/${curl.id}`);
  await editTarget(page, page.getByRole("article", { name: "10 → 8 → 6" }), ["32.5", "27.5", "22.5"]);
  await expect(page.getByRole("article", { name: "10 → 8 → 6" })).toContainText("Target @ 32.5 → 27.5 → 22.5");
  expect((await api.json("GET", `/v1/variants/${st.id}`)).target_weight).toBe(3000);
  const member = (await api.json("GET", `/v1/supersets/${ss.id}`)).members[0].variant;
  expect(member.target_weight).toBe(3000);

  await editTarget(page, page.getByRole("article", { name: "3 × 10" }).first(), ["35"]);
  expect((await api.json("GET", `/v1/variants/${dr.id}`)).steps.map((s: { target_weight: number }) => s.target_weight)).toEqual([3250, 2750, 2250]);
  expect((await api.json("GET", `/v1/supersets/${ss.id}`)).members[0].variant.target_weight).toBe(3000);
  await api.dispose();
});

test("supersets with a drop member and the same exercise twice; drops in any direction; one step refused", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const std = curl.variations[0];
  await makeVariation(api, curl.id, "Incline bench", "Standard");

  // Falling, rising and mixed drop steps are accepted; one step is refused.
  for (const steps of [[[10, 30], [8, 25]], [[6, 20], [8, 25], [10, 30]], [[10, 25], [10, 25], [12, 20]]] as [number, number][][]) {
    await makeVariant(api, std.id, drop(...steps));
  }
  const one = await api.json("POST", "/v1/variants", { variation_id: std.id, ...drop([10, 30]) }, 400);
  expect(one.error.code).toBe("drop_too_short");

  // A superset with a drop-set member (arranged through the API).
  const withDrop = await makeSuperset(api, [
    { variationId: std.id, scheme: straight(3, 12, 30) },
    { variationId: std.id, scheme: drop([10, 20], [8, 15]) },
  ]);
  expect(withDrop.members.map((m: { variant: { style: string } }) => m.variant.style)).toEqual(["straight", "drop"]);

  // The same exercise twice, in two variations, built in the UI.
  const routine = await makeRoutine(api, "Curl day", [{ superset_id: withDrop.id }]);
  await page.goto(`/routines/${routine.id}`);
  await page.getByRole("button", { name: "Add superset" }).click();
  const dialog = page.getByRole("dialog", { name: "Add superset" });
  for (const variation of ["Standard", "Incline bench"]) {
    await dialog.getByRole("button", { name: "Add member" }).click();
    await dialog.getByRole("button", { name: /^Bicep Curl/ }).click();
    await dialog.getByRole("radio", { name: variation }).click();
    await dialog.getByRole("radio", { name: "New scheme" }).click();
    await dialog.getByRole("textbox", { name: "Target lb" }).fill("25");
    await dialog.getByRole("button", { name: `Add Bicep Curl · ${variation} · new scheme` }).click();
  }
  await expect(dialog.getByRole("listitem")).toHaveText([/A.*Bicep Curl · Standard/, /B.*Bicep Curl · Incline bench/]);
  await dialog.getByRole("button", { name: "Add superset to routine" }).click();
  await expect(page.getByRole("article", { name: /^2\. Bicep Curl · Standard \+ Bicep Curl · Incline bench/ })).toBeVisible();
  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);
  const saved = await api.json("GET", `/v1/routines/${routine.id}`);
  expect(saved.items).toHaveLength(2);
  expect(saved.items[1].superset.members.map((m: { variant: { shown_variation_name: string } }) => m.variant.shown_variation_name)).toEqual(["Standard", "Incline bench"]);
  await api.dispose();
});
