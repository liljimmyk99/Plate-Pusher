/**
 * M1 gate: the exercise library (use case 2). Create weighted, bodyweight,
 * assisted and duration exercises with several equal muscle groups and
 * how-to notes; archive one; delete one without history.
 */
import type { Page } from "@playwright/test";
import { expect, heading, test } from "../support/fixtures";
import { makeExercise } from "../support/library";
import { Api } from "../support/stack";

/**
 * Creates an exercise with the New exercise dialog and waits for its page.
 * @param page - The signed-in page.
 * @param name - The exercise's name.
 * @param opts - Its muscle groups, and its tracking, load type and how-to notes where they aren't
 *   the defaults.
 */
async function createExercise(
  page: Page,
  name: string,
  opts: { groups: string[]; tracking?: "Weight × reps" | "Duration"; load?: "Weighted" | "Bodyweight" | "Assisted"; notes?: string },
) {
  await page.goto("/exercises");
  await page.getByRole("button", { name: "New exercise" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New exercise" });
  await dialog.getByLabel("Name").fill(name);
  for (const g of opts.groups) await dialog.getByRole("button", { name: g, exact: true }).click();
  if (opts.tracking) await dialog.getByRole("radio", { name: opts.tracking }).click();
  if (opts.load) await dialog.getByRole("radio", { name: opts.load }).click();
  if (opts.notes) await dialog.getByLabel("How to do it (optional)").fill(opts.notes);
  await dialog.getByRole("button", { name: "Create exercise" }).click();
  await expect(heading(page)).toHaveText(name);
}

test("creates weighted, bodyweight, assisted and timed exercises with muscle groups and notes", async ({ signedIn: page, account }) => {
  await createExercise(page, "Cable Row", { groups: ["Back", "Arms"], notes: "Pull to the hip\nPause" });
  await expect(page.getByRole("region", { name: "How to do it" }).getByRole("listitem")).toHaveText(["Pull to the hip", "Pause"]);
  await createExercise(page, "Weighted Dip", { groups: ["Chest"], load: "Bodyweight" });
  await createExercise(page, "Assisted Pull-up", { groups: ["Back"], load: "Assisted" });
  await createExercise(page, "Plank Hold", { groups: ["Cardio"], tracking: "Duration" });

  const api = await Api.as(account);
  try {
    const groups = Object.fromEntries(
      (await api.json("GET", "/v1/muscle-groups")).items.map((g: { id: string; name: string }) => [g.name, g.id]),
    );
    const byName = Object.fromEntries((await api.json("GET", "/v1/exercises")).items.map((e: { name: string }) => [e.name, e]));
    // Groups are equal; tracking, load and notes live on the one unnamed variation.
    expect(byName["Cable Row"]).toMatchObject({
      muscle_group_ids: [groups.Back, groups.Arms],
      variations: [{ name: null, tracking: "weight_reps", load: "weighted", notes: "Pull to the hip\nPause" }],
    });
    expect(byName["Weighted Dip"].variations[0].load).toBe("bodyweight");
    expect(byName["Assisted Pull-up"].variations[0].load).toBe("assisted");
    expect(byName["Plank Hold"].variations[0].tracking).toBe("duration");
  } finally {
    await api.dispose();
  }

  // The library lists an exercise under each of its groups; the Arms filter finds Cable Row.
  await page.goto("/exercises");
  await expect(page.getByRole("heading", { name: "Back · 2" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Arms · 1" })).toBeVisible();
  await page.getByRole("group", { name: "Filter by muscle group" }).getByRole("button", { name: "Arms" }).click();
  await expect(page.getByRole("link", { name: /Cable Row/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Plank Hold/ })).toHaveCount(0);
});

test("archives an exercise and deletes one without history", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const keep = await makeExercise(api, "Hammer Curl");
  const gone = await makeExercise(api, "Spare Curl");
  await page.goto(`/exercises/${keep.id}`);
  await page.getByRole("button", { name: "Edit Hammer Curl" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Archived");
  await page.goto("/exercises");
  await expect(page.getByRole("link", { name: /Hammer Curl/ })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Show archived" }).click();
  await expect(page.getByRole("link", { name: /Hammer Curl.*Archived/ })).toBeVisible();

  await page.goto(`/exercises/${gone.id}`);
  await page.getByRole("button", { name: "Edit Spare Curl" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(heading(page)).toHaveText("Exercises");
  expect((await api.get(`/v1/exercises/${gone.id}`)).status()).toBe(404);
  await api.dispose();
});
