/**
 * Global search (use case 20): exercises, routines and finished workouts from
 * one box. Arranged through the API, searched through the UI. Generic names.
 */
import type { Page } from "@playwright/test";
import { expect, heading, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";
import { loggedWorkout, reps } from "../support/workouts";

/**
 * Finds the search box.
 * @param page - The page showing Search.
 * @returns A locator for the box.
 */
const box = (page: Page) => page.getByRole("searchbox", { name: "Search exercises, routines and workouts" });

/**
 * Finds one of the three result sections, whatever its count.
 * @param page - The page showing Search.
 * @param title - The section's title.
 * @returns A locator for the section.
 */
const results = (page: Page, title: "Exercises" | "Routines" | "Workouts") =>
  page.getByRole("region", { name: new RegExp(`^${title} \\(\\d+\\)$`) });

/**
 * Creates Curl with a logged Incline bench variation and an archived Preacher one, in a routine and
 * a finished workout whose own names say neither, plus an unrelated Squat.
 * @param api - The user's API client.
 * @returns The exercise, its two added variations, the routine and the workout's id.
 */
async function arrange(api: Api) {
  const curl = await makeExercise(api, "Curl");
  const incline = await makeVariation(api, curl.id, "Incline bench", "Standard");
  const preacher = await makeVariation(api, curl.id, "Preacher");
  await api.json("POST", `/v1/variations/${preacher.id}/archive`);
  await makeExercise(api, "Squat", "Legs");
  const variant = await makeVariant(api, incline.id, straight(3, 10, 30));
  const routine = await makeRoutine(api, "Day A", [{ variant_id: variant.id }]);
  const workout = await loggedWorkout(api, "2026-11-25", routine.id, [[reps(30, 10)]]);
  return { curl, incline, preacher, routine, workoutId: workout.workout.id as string };
}

test("finds an exercise and a variation, archived too, and links to the exercise page", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const { curl, incline, preacher } = await arrange(api);
  await api.dispose();

  await page.goto("/search");
  await box(page).fill("curl");
  const exercises = results(page, "Exercises");
  await exercises.getByRole("link", { name: "Curl", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/exercises/${curl.id}$`));
  await expect(heading(page)).toHaveText("Curl");

  await page.goto("/search?q=incline");
  await exercises.getByRole("list", { name: "Variations of Curl" }).getByRole("link", { name: "Incline bench" }).click();
  await expect(page).toHaveURL(new RegExp(`/exercises/${curl.id}\\?variation=${incline.id}$`));
  await expect(page.getByRole("group", { name: "Variation Incline bench" })).toBeFocused();

  // An archived variation is marked, and its link shows it on the page.
  await page.goto("/search?q=preacher");
  const link = exercises.getByRole("list", { name: "Variations of Curl" }).getByRole("link", { name: /^Preacher/ });
  await expect(link).toContainText("Archived");
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/exercises/${curl.id}\\?variation=${preacher.id}$`));
  const group = page.getByRole("group", { name: "Variation Preacher" });
  await expect(group).toBeFocused();
  await expect(group).toBeInViewport();
});

test("finds a routine and a finished workout by an exercise inside them, matching every word", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const { routine, workoutId } = await arrange(api);
  await api.dispose();

  await page.goto("/search");
  // Two words, any order and case: the exercise's name and its variation's.
  await box(page).fill("INCLINE curl");
  await expect(results(page, "Exercises").getByRole("link", { name: "Curl", exact: true })).toBeVisible();
  await expect(results(page, "Exercises").getByRole("link", { name: "Squat" })).toHaveCount(0);

  const inRoutine = results(page, "Routines").getByRole("link", { name: /^Day A/ });
  await expect(inRoutine).toContainText("Includes Curl · Incline bench");
  const inWorkouts = results(page, "Workouts").getByRole("link", { name: /^Day A/ });
  await expect(inWorkouts).toContainText("Includes Curl · Incline bench");

  await inRoutine.click();
  await expect(page).toHaveURL(new RegExp(`/routines/${routine.id}$`));
  await page.goBack();
  await inWorkouts.click();
  await expect(page).toHaveURL(new RegExp(`/history/${workoutId}$`));

  // Each word alone matches something; no item holds both.
  await page.goto("/search?q=squat+incline");
  await expect(page.getByRole("status").filter({ hasText: "Nothing matches “squat incline”." })).toBeVisible();
});

test('"/" jumps to the search box, and the text survives a reload', async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await arrange(api);
  await api.dispose();

  await page.keyboard.press("/");
  await expect(page).toHaveURL(/\/search$/);
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("");

  // Already on Search: "/" comes back to the box; inside it, "/" is just text.
  await box(page).blur();
  await page.keyboard.press("/");
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("");

  await page.keyboard.type("curl");
  await expect(page).toHaveURL(/\/search\?q=curl$/);
  await expect(results(page, "Exercises").getByRole("link", { name: "Curl", exact: true })).toBeVisible();
  await page.reload();
  await expect(box(page)).toHaveValue("curl");
  await expect(results(page, "Exercises").getByRole("link", { name: "Curl", exact: true })).toBeVisible();
});

test("says when nothing matches", async ({ signedIn: page }) => {
  await page.goto("/search");
  await box(page).fill("zzzz");
  await expect(page.getByRole("status").filter({ hasText: "Nothing matches “zzzz”." })).toBeVisible();
  await expect(results(page, "Exercises")).toHaveCount(0);
});

test("search is usable at phone width @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const { curl, incline } = await arrange(api);
  await api.dispose();

  await page.getByRole("link", { name: "More" }).click();
  await page.getByRole("link", { name: /^Search/ }).click();
  await expect(heading(page)).toHaveText("Search");
  await box(page).fill("incline curl");
  const variation = results(page, "Exercises").getByRole("link", { name: "Incline bench" });
  await expect(results(page, "Workouts").getByRole("link", { name: /^Day A/ })).toBeVisible();

  // Nothing scrolls sideways, and the results are big enough to tap.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  for (const link of [variation, results(page, "Routines").getByRole("link", { name: /^Day A/ })]) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await variation.tap();
  await expect(page).toHaveURL(new RegExp(`/exercises/${curl.id}\\?variation=${incline.id}$`));
});
