import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { createAccount, type TestAccount } from "./stack";

/** Where the web app keeps its session token (web/src/auth/api.ts). */
export const TOKEN_KEY = "plate-pusher.session-token";

/** Fills and submits the real sign-in screen. The caller checks what happens next. */
export async function submitSignIn(page: Page, username: string, password: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Opens `path` and signs in through the real sign-in screen. */
export async function signIn(page: Page, account: Pick<TestAccount, "username" | "password">, path = "/") {
  await page.goto(path);
  await submitSignIn(page, account.username, account.password);
}

/** The session token the page signed in with. */
export async function pageToken(page: Page): Promise<string> {
  const token = await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY);
  if (!token) throw new Error("the page has no session token");
  return token;
}

export const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/** The avatar button in the desktop dock, which opens the account menu. */
export const profileButton = (page: Page) => page.getByRole("button", { name: /^Account menu for/ });

/** A variation row on the exercise page, opened first (closed rows hide their content). */
export async function openVariationRow(page: Page, name: string): Promise<Locator> {
  const row = page.getByRole("group", { name: `Variation ${name}` });
  const toggle = row.locator("button[aria-expanded]").first();
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  return row;
}

/** Every test gets its own user, made with the real CLI, so tests never see each other's data. */
export const test = base.extend<{ account: TestAccount; signedIn: Page }>({
  account: async ({}, use) => {
    await use(createAccount());
  },
  /** The page, signed in as `account` and showing Today. */
  signedIn: async ({ page, account }, use) => {
    await signIn(page, account);
    await expect(heading(page)).toHaveText("Today");
    await use(page);
  },
});

export { expect };
