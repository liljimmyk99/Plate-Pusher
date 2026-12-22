/**
 * M0 gate: sign in, sign out, wrong password, expired session, forced password
 * change, and the lock-out after 10 failures (e2e/AGENTS.md, issue #11).
 */
import type { Page } from "@playwright/test";
import { expect, heading, pageToken, profileButton, signIn, submitSignIn, test, TOKEN_KEY } from "../support/fixtures";
import { ageSession, Api, createAccount, login, newPassword, newUsername } from "../support/stack";

const SIGN_IN = { level: 1, name: "Sign in" } as const;

/**
 * Fills the Change password form and submits it.
 * @param page - The page showing the form.
 * @param currentLabel - The label of the current password's field.
 * @param current - The current password.
 * @param next - The new password, typed twice.
 */
async function changePassword(page: Page, currentLabel: string, current: string, next: string) {
  await page.getByLabel(currentLabel).fill(current);
  await page.getByLabel("New password", { exact: true }).fill(next);
  await page.getByLabel("Repeat new password").fill(next);
  await page.getByRole("button", { name: "Change password" }).click();
}

test("signs in with a username and password and lands on Today", async ({ page, account }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", SIGN_IN)).toBeVisible();
  await expect(page.getByText("Accounts are created and passwords are reset by an admin.")).toBeVisible();
  await expect(page.getByText(/sign up|forgot password\?/i)).toHaveCount(0);

  // Usernames are case-insensitive.
  await submitSignIn(page, account.username.toUpperCase(), account.password);
  await expect(heading(page)).toHaveText("Today");
  await expect(page).toHaveTitle("Today · Plate Pusher");
  await expect(profileButton(page)).toBeVisible();

  // A reload keeps the session.
  await page.reload();
  await expect(heading(page)).toHaveText("Today");
});

test("a wrong password and an unknown username get the same generic error", async ({ page, account }) => {
  await page.goto("/");
  await submitSignIn(page, account.username, "not-the-password");
  await expect(page.getByRole("alert")).toHaveText("Wrong username or password. Check both and try again.");
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("aria-invalid", "true");

  await submitSignIn(page, newUsername("nobody"), "not-the-password");
  await expect(page.getByRole("alert")).toHaveText("Wrong username or password. Check both and try again.");
  await expect(page.getByRole("heading", SIGN_IN)).toBeVisible();

  // The API can't be told apart either: same status, code and message.
  const wrongPassword = await login(account.username, "not-the-password");
  const unknownUser = await login(newUsername("nobody"), "not-the-password");
  expect(wrongPassword.status).toBe(401);
  expect(unknownUser.status).toBe(401);
  expect(unknownUser.body).toEqual(wrongPassword.body);
  expect(wrongPassword.body).toMatchObject({ error: { code: "invalid_credentials" } });
});

test("signing out revokes this session only", async ({ signedIn: page, account }) => {
  const other = await Api.as(account); // another device
  const token = await pageToken(page);
  try {
    await profileButton(page).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", SIGN_IN)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0); // a plain sign-out has no notice
    expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull();

    const signedOut = await Api.withToken(token);
    try {
      expect((await signedOut.get("/v1/me")).status()).toBe(401);
    } finally {
      await signedOut.dispose();
    }
    expect((await other.get("/v1/me")).status()).toBe(200);
  } finally {
    await other.dispose();
  }
});

test("a user whose password an admin set must choose their own before anything else", async ({ page }) => {
  const account = createAccount("forced", { mustChange: true });
  await signIn(page, account, "/routines");
  await expect(page.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0); // no dock, tab bar or anything else to reach
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeVisible();

  // The API agrees: only me, change password and sign out until then.
  const token = await pageToken(page);
  const api = await Api.withToken(token);
  try {
    const refused = await api.get("/v1/admin/status");
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "password_change_required" } });
    expect((await api.get("/v1/me")).status()).toBe(200);
  } finally {
    await api.dispose();
  }

  // The checklist keeps the button off until the 12-character rule is met; a wrong temporary password is refused.
  const chosen = newPassword();
  await page.getByLabel("Temporary password").fill(account.password);
  await page.getByLabel("New password", { exact: true }).fill("too-short");
  await page.getByLabel("Repeat new password").fill("too-short");
  await expect(page.getByText("At least 12 characters")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change password" })).toBeDisabled();
  await changePassword(page, "Temporary password", "not-the-password", chosen);
  await expect(page.getByText("That isn't your current password.")).toBeVisible();

  await changePassword(page, "Temporary password", account.password, chosen);
  // A brand-new account then chooses its split (M1) before the app opens.
  await expect(heading(page)).toHaveText("Which split do you follow?");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(heading(page)).toHaveText("Settings");

  // The old token stopped working; only the new password signs in now.
  const stale = await Api.withToken(token);
  try {
    expect((await stale.get("/v1/me")).status()).toBe(401);
  } finally {
    await stale.dispose();
  }
  expect((await login(account.username, account.password)).status).toBe(401);
  expect(await login(account.username, chosen)).toMatchObject({ status: 200, body: { must_change_password: false } });
});

test("changing your password in Settings signs out your other sessions", async ({ signedIn: page, account }) => {
  const otherApi = await Api.as(account);
  try {
    const chosen = newPassword();
    await page.goto("/settings");
    await page.getByRole("button", { name: "Change password" }).click();
    const section = page.getByRole("dialog", { name: "Change password" });
    await section.getByLabel("Current password").fill(account.password);
    await section.getByLabel("New password", { exact: true }).fill(chosen);
    await section.getByLabel("Repeat new password").fill(chosen);
    await section.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed")).toBeVisible();

    // This device stays signed in, on its fresh token; the other session is gone.
    await page.reload();
    await expect(heading(page)).toHaveText("Settings");
    expect((await otherApi.get("/v1/me")).status()).toBe(401);
    expect((await login(account.username, chosen)).status).toBe(200);
  } finally {
    await otherApi.dispose();
  }
});

test("a session older than 30 days is refused and the app asks to sign in again", async ({ signedIn: page }) => {
  const token = await pageToken(page);
  ageSession(token, 31);

  const api = await Api.withToken(token);
  try {
    const res = await api.get("/v1/me");
    expect(res.status()).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "session_expired" } });
  } finally {
    await api.dispose();
  }

  await page.reload();
  await expect(page.getByRole("heading", SIGN_IN)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Your session has expired. Please sign in again.");
  expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull();
});

test("10 wrong passwords in a row lock the username for 15 minutes, even for the right password", async ({ page }) => {
  // Its own user, so the lock-out touches nothing else.
  const account = createAccount("locked");
  await page.goto("/");
  for (let i = 0; i < 10; i++) {
    await submitSignIn(page, account.username, `wrong-password-${i}`);
    await expect(page.getByRole("alert")).toHaveText("Wrong username or password. Check both and try again.");
  }

  await submitSignIn(page, account.username, account.password);
  await expect(page.getByRole("alert")).toHaveText("Too many attempts. Sign-in is locked for 15 minutes.");
  await expect(page.getByRole("heading", SIGN_IN)).toBeVisible();

  const locked = await login(account.username, account.password);
  expect(locked.status).toBe(429);
  expect(locked.body).toMatchObject({ error: { code: "rate_limited" } });
  expect(Number(locked.headers["retry-after"])).toBeGreaterThan(14 * 60);

  // Other usernames are not affected.
  const neighbour = createAccount("neighbour");
  expect((await login(neighbour.username, neighbour.password)).status).toBe(200);
});
