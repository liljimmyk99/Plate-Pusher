/**
 * M0 gate: the app shell. The sidebar's seven screens, the profile menu opening
 * Settings and Sign out, and Admin only for admins (e2e/AGENTS.md, issue #11).
 */
import { expect, heading, profileButton, signIn, test } from "../support/fixtures";
import { Api, createAccount } from "../support/stack";

const NAV = ["Today", "Routines", "Exercises", "History", "Search", "Analytics", "Import"];

test("the sidebar lists the seven screens in order and each opens", async ({ signedIn: page }) => {
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(NAV);
  for (const name of NAV.slice(1)) {
    await nav.getByRole("link", { name }).click();
    await expect(heading(page)).toHaveText(name);
    await expect(nav.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
  }
});

test("the profile menu shows who is signed in and opens Settings", async ({ page }) => {
  const account = createAccount("menu", { name: "Pat Example" });
  await signIn(page, account);
  await expect(heading(page)).toHaveText("Today");

  // The avatar's initials are drawn by CSS (decoration, not part of the label).
  await expect(profileButton(page).locator("[data-initials]")).toHaveAttribute("data-initials", "PE");
  await expect(profileButton(page)).toContainText("Pat Example");
  await expect(profileButton(page)).toContainText("Member");
  await expect(profileButton(page)).toHaveAttribute("aria-haspopup", "menu");

  await profileButton(page).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu).toContainText(`@${account.username} · Member`);
  await expect(menu.getByRole("menuitem")).toHaveText(["Settings", "Sign out"]);

  await menu.getByRole("menuitem", { name: "Settings" }).click();
  await expect(heading(page)).toHaveText("Settings");
  await expect(page.getByRole("region", { name: "Change password" })).toBeVisible();
});

test("members never see Admin, and typing its address shows Page not found", async ({ signedIn: page }) => {
  await profileButton(page).click();
  await expect(page.getByRole("menuitem", { name: /Admin/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/admin");
  await expect(heading(page)).toHaveText("Page not found");
});

test("admins see Admin in the profile menu", async ({ page }) => {
  const admin = createAccount("admin", { role: "admin" });
  await signIn(page, admin);
  await expect(profileButton(page)).toContainText("Admin");

  await profileButton(page).click();
  await page.getByRole("menuitem", { name: /^Admin/ }).click();
  await expect(heading(page)).toHaveText("Admin");

  // The API's own check: admin routes refuse members.
  const member = await Api.as(createAccount());
  try {
    const res = await member.get("/v1/admin/status");
    expect(res.status()).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "admin_required" } });
  } finally {
    await member.dispose();
  }
});

test("on a phone the navigation is a sheet @phone", async ({ signedIn: page }) => {
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open navigation" }).click();
  const sheet = page.getByRole("dialog", { name: "Navigation" });
  await expect(sheet.getByRole("link")).toHaveText(NAV);
  await sheet.getByRole("link", { name: "History" }).click();
  await expect(heading(page)).toHaveText("History");
  await expect(sheet).toBeHidden();

  // Sign out from the profile menu inside the sheet.
  await page.getByRole("button", { name: "Open navigation" }).click();
  await profileButton(page).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
});
