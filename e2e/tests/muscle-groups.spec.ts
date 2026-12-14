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
  expect((await api.json("GET", `/v1/exercises/${curl.id}`)).primary_muscle_group_id).toBe((await groupIds(api)).Arms);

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
