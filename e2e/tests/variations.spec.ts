/**
 * M1 gate: variations (use cases 2 and 16). A new exercise gets "Standard";
 * add, rename and archive variations; the exercise page groups variants by
 * variation, then In supersets.
 */
import { expect, test } from "../support/fixtures";
import { drop, makeExercise, makeSuperset, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";

test("variations: Standard, add, rename, archive, and variants grouped by variation", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl");
  const push = await makeExercise(api, "Tricep Pushdown");
  const std = curl.variations[0];
  expect(std.name).toBe("Standard");

  await page.goto(`/exercises/${curl.id}`);
  await page.getByRole("button", { name: /Add variation/ }).click();
  await page.getByRole("textbox", { name: "New variation name" }).fill("Incline bench");
  await page.getByRole("button", { name: "Add variation" }).click();
  await expect(page.getByRole("group", { name: "Variation Incline bench" })).toBeVisible();

  await page.getByRole("button", { name: "Rename Standard" }).click();
  await page.getByRole("textbox", { name: "New name for Standard" }).fill("Standing");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("group", { name: "Variation Standing" })).toBeVisible();

  const inc = (await api.json("GET", `/v1/exercises/${curl.id}`)).variations.find((v: { name: string }) => v.name === "Incline bench");
  await makeVariant(api, std.id, straight(3, 14, 25));
  await makeVariant(api, std.id, straight(4, 10, 30));
  await makeVariant(api, inc.id, drop([10, 25], [8, 20], [6, 15]));
  await makeSuperset(api, [
    { variationId: std.id, scheme: straight(3, 12, 30) },
    { variationId: push.variations[0].id, scheme: straight(3, 12, 50) },
  ]);
  await page.reload();
  const standing = page.getByRole("group", { name: "Variation Standing" });
  await expect(standing.getByRole("article")).toHaveCount(2);
  await expect(standing.getByRole("article", { name: "Standing 4 × 10" })).toContainText("Target @ 30");
  const incline = page.getByRole("group", { name: "Variation Incline bench" });
  await expect(incline.getByRole("article", { name: "Incline bench 10 → 8 → 6" })).toContainText("Drop set");
  await expect(page.getByRole("heading", { name: "In supersets" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Standing 3 × 12" })).toContainText("with Tricep Pushdown");

  // Archive hides it behind Show archived.
  await page.getByRole("button", { name: "Archive Incline bench" }).click();
  await expect(page.getByRole("group", { name: "Variation Incline bench" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Show archived" }).click();
  await expect(page.getByRole("group", { name: "Variation Incline bench" })).toContainText("Archived");
  await api.dispose();
});
