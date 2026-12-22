/**
 * Settings (use case 15, #183): the section menu and deep links, the phone
 * list, the weekly goal (server) beside accent and logging (this device),
 * signed-in devices, and undoing an import from Data. Admin-only Backups is
 * in admin.spec.ts.
 */
import { expect, heading, signIn, test } from "../support/fixtures";
import { makeExercise } from "../support/library";
import { Api } from "../support/stack";

/**
 * Finds the Settings section menu.
 * @param page - The page showing Settings.
 * @returns A locator for the menu.
 */
const menu = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "Settings sections" });

test("the section tabs open each section, deep links work, and members see no admin tabs", async ({ signedIn: page }) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(heading(page)).toHaveText("Settings");
  await expect(menu(page).getByRole("link", { name: "Account" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Signed-in devices" })).toBeVisible();

  await menu(page).getByRole("link", { name: "Preferences" }).click();
  await expect(page).toHaveURL(/\/settings\/preferences$/);
  await expect(page.getByRole("region", { name: "Weekly workout goal" })).toBeVisible();
  await menu(page).getByRole("link", { name: /^Muscle groups/ }).click();
  await expect(page.getByRole("listitem", { name: "Legs" })).toBeVisible();
  await menu(page).getByRole("link", { name: "Data" }).click();
  await expect(page.getByRole("region", { name: "Export", exact: true })).toBeVisible();

  // A deep link opens its section; an unknown one, or an admin one, is not found.
  await page.goto("/settings/muscle-groups");
  await expect(menu(page).getByRole("link", { name: /^Muscle groups/ })).toHaveAttribute("aria-current", "page");
  await expect(menu(page).getByRole("link", { name: /Backups|^Admin/ })).toHaveCount(0);
  for (const path of ["/settings/nothing-here", "/settings/backups", "/settings/admin"]) {
    await page.goto(path);
    await expect(heading(page)).toHaveText("Page not found");
  }
});

test("on a phone, Settings is a list that opens each section with a way back @phone", async ({ signedIn: page }) => {
  await page.goto("/settings");
  await expect(heading(page)).toHaveText("Settings");
  await expect(page.getByRole("heading", { name: "Your lists" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Admin", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Backups/ })).toHaveCount(0);

  await page.getByRole("link", { name: /^Preferences/ }).click();
  await expect(page).toHaveURL(/\/settings\/preferences$/);
  await expect(heading(page)).toHaveText("Preferences");
  await expect(page.getByRole("region", { name: "Weekly workout goal" })).toBeVisible();
  await page.getByRole("link", { name: "All settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.getByRole("link", { name: /^Data/ }).click();
  await expect(heading(page)).toHaveText("Data");
  await page.goBack();
  await expect(heading(page)).toHaveText("Settings");
  await expect(page.getByRole("link", { name: /^Data/ })).toBeVisible();
});

test("the weekly goal follows the account; accent and logging stay on this device", async ({ signedIn: page, account, browser }) => {
  await page.goto("/settings/preferences");
  const goal = page.getByRole("region", { name: "Weekly workout goal" });
  await goal.getByRole("button", { name: "More workouts per week" }).click();
  const api = await Api.as(account);
  await expect.poll(async () => (await api.json("GET", "/v1/settings")).weekly_goal).toBe(4);
  await api.dispose();
  await page.getByRole("radio", { name: "Green" }).click();
  await page.getByRole("radio", { name: "10 lb" }).click();

  // Another browser: the goal comes along, the device preferences don't.
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, ignoreHTTPSErrors: true });
  const other = await ctx.newPage();
  await signIn(other, account, "/settings/preferences");
  await expect(other.getByRole("region", { name: "Weekly workout goal" })).toContainText("4");
  await expect(other.getByRole("radio", { name: "Orange" })).toHaveAttribute("aria-checked", "true");
  await expect(other.getByRole("radio", { name: "5 lb", exact: true })).toHaveAttribute("aria-checked", "true");
  await ctx.close();
});

/**
 * Reads the accent colour the page is using.
 * @param page - The page to read.
 * @returns The root element's `--primary`, in lower case.
 */
const primary = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.style.getPropertyValue("--primary").toLowerCase());

test("accent colour presets and custom hex are kept after a reload on this device", async ({ signedIn: page }) => {
  await page.goto("/settings/preferences");
  await page.getByRole("radio", { name: "Blue" }).click();
  expect(await primary(page)).toBe("#3b82f6");
  await page.reload();
  await expect(page.getByRole("radio", { name: "Blue" })).toHaveAttribute("aria-checked", "true");
  expect(await primary(page)).toBe("#3b82f6");

  await page.getByRole("textbox", { name: "Hex" }).fill("#12ab34");
  await page.getByRole("button", { name: "Use colour" }).click();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Custom" })).toHaveAttribute("aria-checked", "true");
  expect(await primary(page)).toBe("#12ab34");
});

test("weight step and keep-screen-awake are saved on this device", async ({ signedIn: page }) => {
  await page.goto("/settings/preferences");
  await page.getByRole("radio", { name: "10 lb" }).click();
  const awake = page.getByRole("switch", { name: /Keep screen awake/ });
  await expect(awake).toBeChecked();
  await awake.click();
  await page.reload();
  await expect(page.getByRole("radio", { name: "10 lb" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("switch", { name: /Keep screen awake/ })).not.toBeChecked();
});

test("signed-in devices: sign out another device, then everywhere else", async ({ signedIn: page, account }) => {
  const phone = await Api.as(account);
  const tablet = await Api.as(account);
  await page.goto("/settings/account");
  const devices = page.getByRole("region", { name: "Signed-in devices" });
  // Rows include the table's header row.
  const rows = devices.getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(devices.getByText("This device")).toHaveCount(1);

  await rows.getByRole("button", { name: /^Sign out/ }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign out device" }).click();
  await expect(rows).toHaveCount(3);
  const statuses = [(await phone.get("/v1/me")).status(), (await tablet.get("/v1/me")).status()].sort();
  expect(statuses).toEqual([200, 401]);

  await devices.getByRole("button", { name: "Sign out everywhere else" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign out 1 device" }).click();
  await expect(rows).toHaveCount(2);
  expect((await phone.get("/v1/me")).status()).toBe(401);
  expect((await tablet.get("/v1/me")).status()).toBe(401);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  await phone.dispose();
  await tablet.dispose();
});

test("Data: undo a recent import, after a confirm that says what it deletes", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await makeExercise(api, "Generic Press", "Chest");
  await page.goto("/import");
  const file = ["| Date | Routine | Name | Amount | Weight |", "|---|---|---|---|---|", "| 2026-03-02 | Push | Generic Press | 3x10 | 95 |"].join("\n");
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "log.md", mimeType: "text/plain", buffer: Buffer.from(file + "\n") });
  await page.getByRole("button", { name: "Import 1 workout" }).click();
  await expect(heading(page)).toHaveText("Import done");

  await page.goto("/settings/data");
  const row = page.getByRole("row", { name: "log.md" });
  await row.getByRole("button", { name: "Undo import log.md" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Undo import of log.md?" });
  await expect(confirm).toContainText("This deletes 1 workout (3 sets) it added.");
  // Cancel changes nothing.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  expect((await api.json<{ items: unknown[] }>("GET", "/v1/workouts")).items).toHaveLength(1);

  await row.getByRole("button", { name: "Undo import log.md" }).click();
  // The import created a variant, so this is the button's label once the preview has loaded.
  await confirm.getByRole("button", { name: "Undo and remove exercises" }).click();
  await expect(confirm).toBeHidden();
  await expect(row).toContainText("Undone");
  await expect(row.getByRole("button", { name: "Undo import log.md" })).toHaveCount(0);
  expect((await api.json<{ items: unknown[] }>("GET", "/v1/workouts")).items).toHaveLength(0);
  await api.dispose();
});

test("deleting all data takes the typed word and leaves you signed in with nothing logged", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await api.json("POST", "/v1/workouts", { date: "2026-01-05" }, 201);
  await page.goto("/settings/data");
  await page.getByRole("button", { name: "Delete all data" }).click();
  const dialog = page.getByRole("alertdialog");
  const confirm = dialog.getByRole("button", { name: "Delete everything" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await confirm.click();
  await expect(page.getByText(/^Deleted 1 workout/)).toBeVisible();
  expect((await api.get("/v1/me")).status()).toBe(200);
  expect((await api.json<{ items: unknown[] }>("GET", "/v1/muscle-groups")).items).toHaveLength(6);
  await api.dispose();
});
