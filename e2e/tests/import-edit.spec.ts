/**
 * Editing parsed rows in import review (use case 12): bulk-fix a file, skip a
 * row, undo and redo, revert to the file, import and check the history.
 * Generic names only.
 */
import type { Page } from "@playwright/test";
import { expect, heading, test } from "../support/fixtures";
import { makeExercise } from "../support/library";
import { Api } from "../support/stack";

const FILE = [
  "| Date | Routine | Name | Amount | Weight |",
  "|---|---|---|---|---|",
  "| 2026-03-02 | Push | Cable Fly | 3x12 | 30 |", // line 3
  "| 2026-03-02 | Push | Incline Press | lots | 95 |", // line 4
  "| 2026-03-02 | Push | Shoulder Press | lots | 65 |", // line 5
  "| 2026-03-02 | Push | Lateral Raise | 3x15 | 10 |", // line 6
  "",
].join("\n");

/**
 * Finds the review's table of rows.
 * @param page - The page showing the review.
 * @returns A locator for the table.
 */
const rows = (page: Page) => page.getByRole("table", { name: "Rows" });

/**
 * Finds one row of the review.
 * @param page - The page showing the review.
 * @param name - Text in the row, as a regular expression.
 * @returns A locator for the row.
 */
const row = (page: Page, name: string) => rows(page).getByRole("row", { name: new RegExp(name) });

/**
 * Finds a status filter above the rows.
 * @param page - The page showing the review.
 * @param name - The filter's name.
 * @returns A locator for the filter.
 */
const filter = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Show rows" }).getByRole("radio", { name });

/**
 * Finds a button by its exact name.
 * @param page - The page to look in.
 * @param name - The button's name.
 * @returns A locator for the button.
 */
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/**
 * Checks that a status message shows.
 * @param page - The page to look in.
 * @param text - Text in the message.
 * @returns A promise that resolves when it is visible.
 */
const said = (page: Page, text: string) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

test("bulk-fixes a file, skips a row, undoes, imports and shows it in history", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  for (const name of ["Cable Fly", "Incline Press", "Shoulder Press", "Lateral Raise"]) await makeExercise(api, name, "Chest");

  await page.goto("/import");
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "log.md", mimeType: "text/plain", buffer: Buffer.from(FILE) });
  await expect(heading(page)).toHaveText("Review import");
  const summary = page.getByRole("list", { name: "Import summary" });
  await expect(summary).toContainText("2 problem rows");
  await expect(button(page, "Undo")).toBeDisabled();

  // One change to both problem rows: only the filled field is sent.
  await filter(page, "Problem (2)").click();
  await button(page, "Select all 2 matching").click();
  await button(page, "Edit selected").click();
  const dialog = page.getByRole("dialog", { name: "Edit 2 rows" });
  await dialog.getByRole("textbox", { name: "Amount for selected rows" }).fill("3x8");
  await dialog.getByRole("button", { name: "Apply to 2 rows" }).click();
  await expect(dialog).toBeHidden();
  await said(page, "Updated 2 rows.");
  await filter(page, "All (4)").click();
  await expect(summary).toContainText("0 problem rows");
  await expect(row(page, "Incline Press")).toContainText("3 × 8 @ 95");
  await expect(row(page, "Shoulder Press")).toContainText("3 × 8 @ 65");
  await expect(row(page, "Incline Press").getByText("Edited", { exact: true })).toBeVisible();
  await button(page, "Clear selection").click();

  // Skip, undo, redo.
  const raise = row(page, "Lateral Raise");
  await page.getByRole("checkbox", { name: "Select line 6" }).click();
  await button(page, "Skip").click();
  await said(page, "Skipped 1 row.");
  await expect(raise.getByText("Skipped", { exact: true })).toBeVisible();
  await expect(summary).toContainText("1 skipped row");
  await expect(button(page, "Redo")).toBeDisabled();
  await button(page, "Undo").click();
  await said(page, "Undone: 1 row changed back.");
  await expect(raise.getByText("Ready", { exact: true })).toBeVisible();
  await expect(summary).not.toContainText("skipped");
  await button(page, "Redo").click();
  await said(page, "Redone: 1 row changed again.");
  await expect(raise.getByText("Skipped", { exact: true })).toBeVisible();
  await button(page, "Clear selection").click();

  // Revert to the file, then take that back.
  await page.getByRole("checkbox", { name: "Select line 5" }).click();
  await button(page, "Revert to file").click();
  await said(page, "Reverted 1 row to the file. 1 has a problem.");
  await expect(row(page, "Shoulder Press").getByText("Problem", { exact: true })).toBeVisible();
  await expect(row(page, "Shoulder Press").getByText("Edited", { exact: true })).toBeHidden();
  await button(page, "Undo").click();
  await expect(row(page, "Shoulder Press")).toContainText("3 × 8 @ 65");

  // The history lists the steps, newest first.
  await button(page, "History").click();
  const steps = page.getByRole("dialog", { name: "Edit history" }).getByRole("list", { name: "Steps" }).getByRole("listitem");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText("Revert to file");
  await expect(steps.nth(0)).toContainText("Undone");
  await expect(steps.nth(1)).toContainText("Skip");
  await expect(steps.nth(1)).toContainText("Latest");
  await expect(steps.nth(2)).toContainText("2 rows changed · amount");
  await page.keyboard.press("Escape");

  // The changes are on the server.
  await page.reload();
  await expect(row(page, "Incline Press")).toContainText("3 × 8 @ 95");
  await expect(row(page, "Lateral Raise").getByText("Skipped", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Import 1 workout" }).click();
  await expect(heading(page)).toHaveText("Import done");
  const result = page.getByRole("list", { name: "Import result" });
  await expect(result).toContainText("3 entries");
  await expect(result).toContainText("1 row you left out");

  const list = await api.json<{ items: { id: string }[] }>("GET", "/v1/workouts");
  expect(list.items).toHaveLength(1);
  type Set = { segments: { weight: number; reps: number }[] };
  const workout = await api.json<{ entries: { variant: { exercise_name: string }; sets: Set[] }[] }>("GET", `/v1/workouts/${list.items[0].id}`);
  expect(workout.entries.map((e) => [e.variant.exercise_name, e.sets.map((s) => [s.segments[0].weight, s.segments[0].reps])])).toEqual([
    ["Cable Fly", Array(3).fill([3000, 12])],
    ["Incline Press", Array(3).fill([9500, 8])],
    ["Shoulder Press", Array(3).fill([6500, 8])],
  ]);

  await page.getByRole("link", { name: "See your history" }).click();
  await page.getByRole("link", { name: /, Push,/ }).click();
  const detail = page.getByRole("article", { name: "Push" });
  await expect(detail.getByText("Set 1: 95 × 8")).toBeVisible();
  await expect(detail.getByText("Lateral Raise")).toHaveCount(0);
  await api.dispose();
});
