/**
 * Accessibility beyond the main screens (a11y.spec.ts): the deeper screens, the
 * dialogs, onboarding, a phone viewport, and reflow at 320px (WCAG 1.4.10).
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, heading, signIn, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeSuperset, makeVariant, straight } from "../support/library";
import { Api, createAccount } from "../support/stack";
import { quickWorkout } from "../support/workouts";

/**
 * Checks the page as it is now, without stopping at the first failure.
 * @param page - The page.
 * @param where - What is on screen, for the message.
 * @param reflow - Also require no sideways scrolling.
 */
async function check(page: Page, where: string, reflow = false) {
  await page.waitForLoadState("networkidle");
  // Entry animations would otherwise be measured mid-fade.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect
    .soft(
      res.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) })),
      where,
    )
    .toEqual([]);
  if (reflow) {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect.soft(over, `${where}: sideways scroll`).toBeLessThanOrEqual(0);
  }
}

/** Arranges one of everything, and returns the paths of the screens that show it. */
async function arrange(api: Api) {
  const bench = await makeExercise(api, "Bench Press", "Chest", { notes: "Keep elbows tucked" });
  const row = await makeExercise(api, "Cable Row", "Back");
  const v = await makeVariant(api, bench.variations[0].id, straight(3, 10, 135));
  await makeSuperset(api, [
    { variationId: bench.variations[0].id, scheme: straight(3, 8, 95) },
    { variationId: row.variations[0].id, scheme: straight(3, 10, 60) },
  ]);
  const routine = await makeRoutine(api, "Push A", [{ variant_id: v.id }]);
  await quickWorkout(api, "2026-11-25", routine.id);
  const { items } = await api.json<{ items: { id: string }[] }>("GET", "/v1/workouts");
  return [
    `/routines/new`,
    `/routines/${routine.id}`,
    `/exercises/${bench.id}`,
    `/exercises/${bench.id}/variants/${v.id}`,
    `/history/${items[0].id}`,
    `/workout/${items[0].id}/summary`,
    `/workout`,
    `/nowhere`,
    `/settings/account`,
    `/settings/preferences`,
    `/settings/muscle-groups`,
    `/settings/backups`,
  ];
}

for (const size of [
  { width: 1280, height: 800 },
  { width: 320, height: 700 },
]) {
  test(`deeper screens and dialogs have no axe violations at ${size.width}px`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(size);
    const narrow = size.width < 400;
    const admin = createAccount("a11y", { role: "admin" });
    const api = await Api.as(admin);
    const paths = await arrange(api);
    await api.dispose();
    await signIn(page, admin);
    await expect(heading(page)).toHaveText("Today");

    for (const path of ["/", ...paths, "/more", "/import", "/analytics", "/history", "/exercises", "/routines"]) {
      await page.goto(path);
      await expect(heading(page).first()).toBeVisible();
      await check(page, `${path} at ${size.width}`, narrow);
    }

    /** Opens something on a page, checks it, and closes it with Escape. */
    const dialog = async (path: string, open: () => Promise<void>, where: string) => {
      await page.goto(path);
      await expect(heading(page).first()).toBeVisible();
      await open();
      await check(page, `${where} at ${size.width}`, narrow);
      await page.keyboard.press("Escape");
    };
    const click = (name: string | RegExp) => () => page.getByRole("button", { name }).first().click();
    // Import review, with one good row and one problem row, then its edit dialog.
    await page.goto("/import");
    await page.getByLabel("Workout text").fill("Name\tAmount\tWeight\nBench-Press\t3x10\t135\nMystery Lift\tsome\t5");
    await page.getByRole("button", { name: "Review pasted text" }).click();
    await expect(heading(page)).toHaveText("Review import");
    await check(page, `import review at ${size.width}`, narrow);
    await page.getByRole("button", { name: /^Edit line/ }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await check(page, `edit row at ${size.width}`, narrow);
    await page.keyboard.press("Escape");

    await dialog("/routines", click("New group"), "new group");
    await dialog("/exercises", click(/New exercise/), "new exercise");
    await dialog(paths[1], click(/Add exercise/), "add exercise");
    await dialog(
      paths[1],
      async () => {
        await click(/Add exercise/)();
        await page.getByRole("dialog").getByRole("button", { name: /Bench Press/ }).first().click();
      },
      "variation picker",
    );
    await dialog(
      paths[2],
      async () => {
        await click("Edit Bench Press")();
        await page.getByRole("menuitem", { name: "Share…" }).click();
      },
      "share",
    );
    await dialog("/settings/account", click("Change password"), "change password");
    await dialog("/settings/data", click("Delete all data"), "delete all data");
    await dialog("/", () => page.keyboard.press("?"), "shortcuts");
    await dialog("/", () => page.keyboard.press("ControlOrMeta+k"), "command palette");
  });
}

test("first sign-in has no axe violations and its split is one tab stop with arrow keys", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signIn(page, createAccount("a11y", { onboarded: false }));
  await expect(heading(page)).toHaveText("Which split do you follow?");
  await check(page, "onboarding", true);
  const first = page.getByRole("radio", { name: /Body-part/ });
  await first.focus();
  await page.keyboard.press("ArrowRight", { delay: 50 }); // Radix selects only while the arrow is down
  await expect(page.getByRole("radio", { name: /Push \/ Pull/ })).toBeFocused();
  await expect(page.getByRole("radio", { name: /Push \/ Pull/ })).toBeChecked();
});
