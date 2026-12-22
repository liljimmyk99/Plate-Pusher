import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { createAccount, type TestAccount } from "./stack";

/** Where the web app keeps its session token (web/src/auth/api.ts). */
export const TOKEN_KEY = "plate-pusher.session-token";

/**
 * Fills and submits the real sign-in screen. The caller checks what happens next.
 * @param page - The page showing the sign-in screen.
 * @param username - The username to type.
 * @param password - The password to type.
 */
export async function submitSignIn(page: Page, username: string, password: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/**
 * Opens `path` and signs in through the real sign-in screen.
 * @param page - The page to sign in on.
 * @param account - The account's username and password.
 * @param path - The path to open first.
 */
export async function signIn(page: Page, account: Pick<TestAccount, "username" | "password">, path = "/") {
  await page.goto(path);
  await submitSignIn(page, account.username, account.password);
}

/**
 * Reads the session token the page signed in with. Throws when there is none.
 * @param page - A signed-in page.
 * @returns The token from the page's local storage.
 */
export async function pageToken(page: Page): Promise<string> {
  const token = await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY);
  if (!token) throw new Error("the page has no session token");
  return token;
}

/**
 * Finds the page's main heading (level 1).
 * @param page - The page to look in.
 * @returns A locator for the heading.
 */
export const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/**
 * Finds the avatar button in the desktop dock, which opens the account menu.
 * @param page - The page to look in.
 * @returns A locator for the button.
 */
export const profileButton = (page: Page) => page.getByRole("button", { name: /^Account menu for/ });

/**
 * Opens a variation's row on the exercise page (closed rows hide their content).
 * @param page - The page showing the exercise.
 * @param name - The variation's name.
 * @returns A locator for the open row.
 */
export async function openVariationRow(page: Page, name: string): Promise<Locator> {
  const row = page.getByRole("group", { name: `Variation ${name}` });
  const toggle = row.locator("button[aria-expanded]").first();
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  return row;
}

/** Every test gets its own user, made with the real CLI, so tests never see each other's data. */
export const test = base.extend<{ account: TestAccount; signedIn: Page }>({
  /**
   * Fixture: a new, onboarded account for the test.
   * @param fixtures - No other fixtures are used.
   * @param use - Runs the test with the account.
   */
  account: async ({}, use) => {
    await use(createAccount());
  },
  /**
   * Fixture: the page, signed in as `account` and showing Today.
   * @param fixtures - The test's `page` and `account`.
   * @param use - Runs the test with the page.
   */
  signedIn: async ({ page, account }, use) => {
    await signIn(page, account);
    await expect(heading(page)).toHaveText("Today");
    await use(page);
  },
});

export { expect };
