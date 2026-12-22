/**
 * M5 gate: accessibility. axe (WCAG 2.2 A and AA rules) on every main screen
 * with each preset accent, a visible focus ring for keyboard users, and the
 * workout screen's set controls at least 48px on a phone (root §8).
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, heading, signIn, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api, createAccount } from "../support/stack";
import { quickWorkout } from "../support/workouts";

const ACCENTS = ["orange", "blue", "green", "red"] as const;

const SCREENS: { path: string; title: string }[] = [
  { path: "/", title: "Today" },
  { path: "/routines", title: "Routines" },
  { path: "/exercises", title: "Exercises" },
  { path: "/history", title: "History" },
  { path: "/search?q=bench", title: "Search" },
  { path: "/analytics", title: "Analytics" },
  { path: "/import", title: "Import" },
  { path: "/settings", title: "Settings" },
  { path: "/settings/admin", title: "Settings" },
  { path: "/settings/data", title: "Settings" },
  { path: "/settings/shortcuts", title: "Settings" },
  { path: "/settings/server", title: "Settings" },
];

/**
 * Runs axe's WCAG 2.0–2.2 A and AA rules.
 * @param page - The page to check.
 * @returns The violations: each rule's id, impact and first three elements.
 */
async function axe(page: Page) {
  const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
}

/**
 * Saves an accent colour in the page's preferences. It shows after a reload.
 * @param page - A page already on the app.
 * @param accent - The accent's name or hex.
 */
async function setAccent(page: Page, accent: string) {
  await page.evaluate((a) => {
    const prefs = JSON.parse(localStorage.getItem("prefs") ?? "{}");
    localStorage.setItem("prefs", JSON.stringify({ ...prefs, accent: a }));
  }, accent);
}

test("the sign-in screen has no axe violations", async ({ page }) => {
  await page.goto("/");
  await expect(heading(page)).toHaveText("Sign in");
  expect(await axe(page)).toEqual([]);
});

for (const accent of ACCENTS) {
  test(`every main screen has no axe violations with the ${accent} accent`, async ({ page }) => {
    const admin = createAccount("a11y", { role: "admin" });
    const api = await Api.as(admin);
    const bench = await makeExercise(api, "Bench Press", "Chest");
    const v = await makeVariant(api, bench.variations[0].id, straight(3, 10, 135));
    const routine = await makeRoutine(api, "Push A", [{ variant_id: v.id }]);
    await quickWorkout(api, "2026-11-25", routine.id);
    await api.dispose();

    await signIn(page, admin);
    await expect(heading(page)).toHaveText("Today");
    await setAccent(page, accent);
    for (const s of SCREENS) {
      await page.goto(s.path);
      await expect(heading(page)).toHaveText(s.title);
      await page.waitForLoadState("networkidle");
      // Search is checked with a result of every kind on screen.
      if (s.title === "Search") await expect(page.getByText("Includes Bench Press", { exact: true }).first()).toBeVisible();
      expect(await axe(page), `${s.path} (${accent})`).toEqual([]);
    }
  });
}

test("keyboard focus is always visible", async ({ signedIn: page }) => {
  // Tab through the first stops of Today; each focused element draws an
  // outline or a ring (box-shadow).
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    const style = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      return { tag: el.tagName, outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0, ring: cs.boxShadow !== "none" };
    });
    if (!style) continue;
    expect(style.outline || style.ring, `focus on ${style.tag} (tab ${i + 1})`).toBe(true);
  }
});

test("the workout screen has no axe violations and 48px set controls @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const bench = await makeExercise(api, "Bench Press", "Chest");
  const v = await makeVariant(api, bench.variations[0].id, straight(2, 10, 135));
  await makeRoutine(api, "Push A", [{ variant_id: v.id }]);
  await api.dispose();

  await page.goto("/");
  await page.getByRole("button", { name: "Start Push A" }).click();
  await expect(heading(page)).toHaveText("Push A");
  for (const name of ["Done, set 1", "More weight, set 1", "Less weight, set 1"]) {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    expect(box.height, name).toBeGreaterThanOrEqual(48);
    expect(box.width, name).toBeGreaterThanOrEqual(44);
  }
  expect(await axe(page)).toEqual([]);
});
