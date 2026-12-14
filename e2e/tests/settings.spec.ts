/**
 * M1 gate: Settings (use case 15): accent colour, logging prefs (per device)
 * and signed-in devices.
 */
import { expect, test } from "../support/fixtures";
import { Api } from "../support/stack";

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
