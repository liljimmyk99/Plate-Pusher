/**
 * M1 gate (redrawn in M7): variations (use cases 2 and 16). A new exercise has
 * one unnamed variation; adding a second names both; variations with their
 * own load types, notes and extra muscle groups (an extra group shows the
 * exercise in that group's filter); rename and archive; the exercise page
 * groups variants by variation, then In supersets.
 */
import { expect, openVariationRow, test } from "../support/fixtures";
import { drop, groupIds, makeExercise, makeSuperset, makeVariant, straight } from "../support/library";
import { Api } from "../support/stack";

test("variations: unnamed first, add, rename, archive, and variants grouped by variation", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const g = await groupIds(api);
  const curl = await makeExercise(api, "Bicep Curl");
  const push = await makeExercise(api, "Tricep Pushdown");
  const first = curl.variations[0];
  expect(first.name).toBeNull();

  // Adding a second names the first one too, with its own load, notes and an extra group.
  await page.goto(`/exercises/${curl.id}`);
  await page.getByRole("button", { name: /^Add variation/ }).click();
  const add = page.getByRole("dialog", { name: "Add a variation" });
  await add.getByLabel(/^Existing variation/).fill("Standard");
  await add.getByLabel("New variation", { exact: true }).fill("Incline bench");
  await add.getByRole("radio", { name: "Bodyweight" }).click();
  await add.getByRole("button", { name: "Shoulders", exact: true }).click();
  await add.getByLabel("How to do it (optional)").fill("Lean back");
  await add.getByRole("button", { name: "Add Incline bench" }).click();
  const incRow = await openVariationRow(page, "Incline bench");
  await expect(incRow).toContainText("Bodyweight");
  await expect(incRow.getByRole("list", { name: "Notes for Incline bench" })).toHaveText("Lean back");
  await expect(incRow.getByRole("list", { name: "Extra muscle groups for Incline bench" })).toHaveText("Shoulders");
  const inc = (await api.json("GET", `/v1/exercises/${curl.id}`)).variations.find((v: { name: string }) => v.name === "Incline bench");
  expect(inc).toMatchObject({ load: "bodyweight", extra_muscle_group_ids: [g.Shoulders] });

  // The extra group shows the exercise in that group's filter.
  await page.goto("/exercises");
  await page.getByRole("group", { name: "Filter by muscle group" }).getByRole("button", { name: "Shoulders" }).click();
  await expect(page.getByRole("link", { name: /Bicep Curl/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Tricep Pushdown/ })).toHaveCount(0);

  // Rename through the row's Edit menu.
  await page.goto(`/exercises/${curl.id}`);
  const std = await openVariationRow(page, "Standard");
  await std.getByRole("button", { name: "Edit Standard" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "New name for Standard" }).fill("Standing");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("group", { name: "Variation Standing" })).toBeVisible();

  await makeVariant(api, first.id, straight(3, 14, 25));
  await makeVariant(api, first.id, straight(4, 10, 30));
  await makeVariant(api, inc.id, drop([10, 25], [8, 20], [6, 15]));
  await makeSuperset(api, [
    { variationId: first.id, scheme: straight(3, 12, 30) },
    { variationId: push.variations[0].id, scheme: straight(3, 12, 50) },
  ]);
  await page.reload();
  const standing = await openVariationRow(page, "Standing");
  await expect(standing.getByRole("article")).toHaveCount(2);
  await expect(standing.getByRole("article", { name: "Standing 4 × 10" })).toContainText("Target @ 30");
  const incline = await openVariationRow(page, "Incline bench");
  await expect(incline.getByRole("article", { name: "Incline bench 10 → 8 → 6" })).toContainText("Drop set");
  await expect(page.getByRole("heading", { name: "In supersets" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Standing 3 × 12" })).toContainText("with Tricep Pushdown");

  // Archive hides it behind Show archived.
  await incline.getByRole("button", { name: "Edit Incline bench" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive Incline bench" }).click();
  await expect(page.getByRole("group", { name: "Variation Incline bench" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Show archived" }).click();
  await expect(page.getByRole("group", { name: "Variation Incline bench" })).toContainText("Archived");
  await api.dispose();
});
