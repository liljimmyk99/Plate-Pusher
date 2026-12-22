/**
 * M1 gate: muscle groups (use case 15). Deprecate one in use (hidden from
 * pickers, kept on exercises), restore it, delete an unused one; deleting
 * one in use is refused.
 */
import { expect, test } from "../support/fixtures";
import { groupIds, makeExercise } from "../support/library";
import { Api } from "../support/stack";

test("deprecate, restore and delete muscle groups", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Bicep Curl", "Arms");

  await page.goto("/settings/muscle-groups");
  const arms = page.getByRole("listitem", { name: "Arms" });
  await expect(arms).toContainText("1 exercise");
  await expect(arms.getByRole("button", { name: "Delete Arms" })).toHaveCount(0);
  await arms.getByRole("button", { name: "Deprecate Arms" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deprecate" }).click();
  await expect(arms).toContainText("Deprecated");

  // Hidden from pickers and filters, kept on the exercise.
  await page.goto("/exercises");
  await expect(page.getByRole("group", { name: "Filter by muscle group" }).getByRole("button", { name: "Arms" })).toHaveCount(0);
  await page.getByRole("button", { name: "New exercise" }).first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Arms", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto(`/exercises/${curl.id}`);
  await expect(page.getByText("ARMS", { exact: false }).first()).toBeVisible();
  expect((await api.json("GET", `/v1/exercises/${curl.id}`)).muscle_group_ids).toEqual([(await groupIds(api)).Arms]);

  // The API refuses to delete a group in use.
  const res = await api.json("DELETE", `/v1/muscle-groups/${(await groupIds(api)).Arms}`, undefined, 409);
  expect(res.error.code).toBe("muscle_group_in_use");

  await page.goto("/settings/muscle-groups");
  await page.getByRole("listitem", { name: "Arms" }).getByRole("button", { name: "Restore Arms" }).click();
  await expect(page.getByRole("listitem", { name: "Arms" })).not.toContainText("Deprecated");
  await page.getByRole("listitem", { name: "Cardio" }).getByRole("button", { name: "Delete Cardio" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete group" }).click();
  await expect(page.getByRole("listitem", { name: "Cardio" })).toHaveCount(0);
  expect(Object.keys(await groupIds(api))).not.toContain("Cardio");
  await api.dispose();
});

test("add, rename and reorder muscle groups", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  /**
   * Lists the user's muscle groups, deprecated ones included.
   * @returns The names, in order.
   */
  const names = async () =>
    (await api.json<{ items: { name: string }[] }>("GET", "/v1/muscle-groups?include_deprecated=true")).items.map((g) => g.name);

  await page.goto("/settings/muscle-groups");
  await page.getByRole("textbox", { name: "New muscle group" }).fill("Core");
  await page.getByRole("button", { name: "Add group" }).click();
  await expect(page.getByRole("listitem", { name: "Core" })).toContainText("Not used");
  await expect(page.getByRole("textbox", { name: "New muscle group" })).toHaveValue("");

  await page.getByRole("button", { name: "Rename Core" }).click();
  await page.getByRole("textbox", { name: "New name for Core" }).fill("Abs");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("listitem", { name: "Abs" })).toBeVisible();
  await expect(page.getByRole("listitem", { name: "Core" })).toHaveCount(0);

  // New groups go last; Move up swaps it with Cardio, Move down on Legs swaps the first two.
  await expect.poll(names).toEqual(["Legs", "Chest", "Back", "Shoulders", "Arms", "Cardio", "Abs"]);
  await page.getByRole("button", { name: "Move Abs", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(names).toEqual(["Legs", "Chest", "Back", "Shoulders", "Arms", "Abs", "Cardio"]);
  await page.getByRole("button", { name: "Move Legs", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move down" }).click();
  await expect.poll(names).toEqual(["Chest", "Legs", "Back", "Shoulders", "Arms", "Abs", "Cardio"]);
  await page.getByRole("button", { name: "Move Chest", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("region", { name: "Muscle groups" }).getByRole("listitem")).toHaveText([/^Chest/, /^Legs/, /^Back/, /^Shoulders/, /^Arms/, /^Abs/, /^Cardio/]);
  await api.dispose();
});
