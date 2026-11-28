/**
 * M1 gate: first sign-in (use case 14). Each split creates its routine
 * groups; Skip creates none; the weekly goal is saved.
 */
import { expect, heading, signIn, test } from "../support/fixtures";
import { Api, createAccount } from "../support/stack";

const SPLITS = [
  { name: /^Body-part split/, groups: ["Legs", "Chest", "Back", "Shoulders", "Arms"] },
  { name: /^Push \/ Pull \/ Legs/, groups: ["Push", "Pull", "Legs"] },
  { name: /^Upper \/ Lower/, groups: ["Upper", "Lower"] },
  { name: /^Full body/, groups: ["Full Body A", "Full Body B"] },
];

for (const split of SPLITS) {
  test(`${split.groups.join(", ")}: the split creates its routine groups and saves the goal`, async ({ page }) => {
    const account = createAccount("split", { onboarded: false });
    await signIn(page, account);
    await expect(heading(page)).toHaveText("Which split do you follow?");
    await page.getByRole("radio", { name: split.name }).click();
    await page.getByRole("button", { name: "More workouts per week" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(heading(page)).toHaveText("Today");

    const api = await Api.as(account);
    try {
      const groups = await api.json<{ items: { name: string }[] }>("GET", "/v1/routine-groups");
      expect(groups.items.map((g) => g.name)).toEqual(split.groups);
      expect((await api.json("GET", "/v1/settings")).weekly_goal).toBe(4);
      expect((await api.json<{ items: unknown[] }>("GET", "/v1/routines")).items).toHaveLength(0);
    } finally {
      await api.dispose();
    }
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Routines" }).click();
    for (const g of split.groups) await expect(page.getByRole("region", { name: g })).toBeVisible();
  });
}

test("Skip creates no groups, keeps the default goal, and isn't asked again", async ({ page }) => {
  const account = createAccount("skip", { onboarded: false });
  await signIn(page, account);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(heading(page)).toHaveText("Today");
  const api = await Api.as(account);
  try {
    expect((await api.json<{ items: unknown[] }>("GET", "/v1/routine-groups")).items).toHaveLength(0);
    expect((await api.json("GET", "/v1/settings")).weekly_goal).toBe(3);
    await api.json("POST", "/v1/onboarding", { split: "custom" }, 409);
  } finally {
    await api.dispose();
  }
  await page.reload();
  await expect(heading(page)).toHaveText("Today");
});
