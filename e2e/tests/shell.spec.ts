/**
 * M0 gate, redrawn in M6 (#211): the app shell. The dock's seven screens, the
 * account menu opening Settings and Sign out, Admin only for admins, and on a
 * phone the tab bar, More and the Start sheet (root AGENTS.md use case 22).
 */
import { expect, heading, profileButton, signIn, test } from "../support/fixtures";
import { makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api, createAccount } from "../support/stack";

const NAV = ["Today", "Routines", "Exercises", "History", "Search", "Analytics", "Import"];

test("the dock lists the seven screens in order and each opens", async ({ signedIn: page }) => {
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(NAV);
  for (const name of NAV.slice(1)) {
    await nav.getByRole("link", { name }).click();
    await expect(heading(page)).toHaveText(name);
    await expect(nav.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
  }
});

test("the account menu shows who is signed in and opens Settings", async ({ page }) => {
  const account = createAccount("menu", { name: "Pat Example" });
  await signIn(page, account);
  await expect(heading(page)).toHaveText("Today");

  // The avatar's initials are drawn by CSS (decoration, not part of the label).
  await expect(profileButton(page).locator("[data-initials]")).toHaveAttribute("data-initials", "PE");
  await expect(profileButton(page)).toHaveAttribute("aria-haspopup", "menu");

  await profileButton(page).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu).toContainText(`@${account.username} · Member`);
  await expect(menu.getByRole("menuitem")).toHaveText(["Settings", "Sign out"]);

  await menu.getByRole("menuitem", { name: "Settings" }).click();
  await expect(heading(page)).toHaveText("Settings");
  await expect(page.getByRole("region", { name: "Password & sign-in" })).toBeVisible();
});

test("members never see Admin, and typing its address shows Page not found", async ({ signedIn: page }) => {
  await profileButton(page).click();
  await expect(page.getByRole("menuitem", { name: /Admin/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/admin");
  await expect(heading(page)).toHaveText("Page not found");
});

test("admins see Admin in the account menu", async ({ page }) => {
  const admin = createAccount("admin", { role: "admin" });
  await signIn(page, admin);

  await profileButton(page).click();
  await expect(page.getByRole("menu", { name: "Account" }).getByRole("menuitem")).toHaveText(["Settings", /^Admin/, "Sign out"]);
  await page.getByRole("menuitem", { name: /^Admin/ }).click();
  await expect(page).toHaveURL(/\/settings\/admin$/);
  await expect(profileButton(page)).toHaveAttribute("data-active-page", "true");

  await profileButton(page).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();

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

test("on a phone there is a tab bar and a More screen @phone", async ({ signedIn: page }) => {
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Today", "Routines", "History", "More"]);
  await expect(nav.getByRole("button", { name: "Start" })).toBeVisible();
  await nav.getByRole("link", { name: "History" }).click();
  await expect(heading(page)).toHaveText("History");

  await nav.getByRole("link", { name: "More" }).click();
  const more = page.getByRole("main").getByRole("link");
  await expect(more).toHaveText([/^Exercises/, /^Search/, /^Analytics/, /^Import/, /^Settings/]); // no Admin for members
  await page.getByRole("main").getByRole("link", { name: /^Import/ }).click();
  await expect(heading(page)).toHaveText("Import");
  await expect(nav.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");

  await nav.getByRole("link", { name: "More" }).click();
  await page.getByRole("button", { name: /^Sign out/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
});

test("an admin's More screen lists Admin @phone", async ({ page }) => {
  await signIn(page, createAccount("admin", { role: "admin" }));
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "More" }).click();
  await page.getByRole("main").getByRole("link", { name: /^Admin/ }).click();
  await expect(heading(page)).toHaveText("Admin");
  await expect(page).toHaveURL(/\/settings\/admin$/);
});

test("the Start sheet starts a routine, and the centre button then reads Resume @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const squat = await makeExercise(api, "Back Squat", "Legs");
  const v = await makeVariant(api, squat.variations[0].id, straight(3, 5, 185));
  await makeRoutine(api, "Full Body A", [{ variant_id: v.id }]);
  await makeRoutine(api, "Full Body B", [{ variant_id: v.id }]);
  await api.dispose();
  await page.reload();

  const nav = page.getByRole("navigation", { name: "Main" });
  const start = nav.getByRole("button", { name: "Start" });
  await expect(start).toHaveAttribute("aria-haspopup", "dialog");
  await start.click();
  const sheet = page.getByRole("dialog", { name: "Start a workout" });
  await expect(sheet.getByRole("button", { name: "Start Empty Workout" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await start.click();
  await sheet.getByRole("button", { name: "1 more routine in No group" }).click();
  await sheet.getByRole("button", { name: "Start Full Body B" }).click();
  await expect(page).toHaveURL(/\/workout$/);
  await expect(heading(page)).toHaveText("Full Body B");
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0); // the workout screen is full-screen

  await page.goto("/");
  await expect(nav.getByRole("button", { name: "Start" })).toHaveCount(0);
  await nav.getByRole("link", { name: "Resume" }).click();
  await expect(page).toHaveURL(/\/workout$/);
  await expect(heading(page)).toHaveText("Full Body B");
});
