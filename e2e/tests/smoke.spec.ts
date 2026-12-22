/**
 * M0 gate: /healthz, HTTPS and HSTS on the stack, served through the app's
 * real site block from /deploy (e2e/AGENTS.md, issue #11).
 */
import { expect, test } from "@playwright/test";
import { HSTS_URL } from "../support/stack";

test("/healthz answers without a token, and is never cached", async ({ request }) => {
  const res = await request.get("/healthz");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ status: "ok" });
  expect(res.headers()["cache-control"]).toBe("no-store");
});

test("the app is served over HTTPS with the security headers", async ({ page }) => {
  const res = await page.goto("/");
  expect(page.url()).toMatch(/^https:/);
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("default-src 'self'");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["server"]).toBeUndefined();
  // localhost itself never gets HSTS (browsers would apply it to every local port).
  expect(h["strict-transport-security"]).toBeUndefined();
});

test("a real hostname gets HSTS", async ({ page }) => {
  const res = await page.goto(`${HSTS_URL}/healthz`);
  expect(res!.status()).toBe(200);
  expect(res!.headers()["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
});

test("the sign-in screen loads with no CSP violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (/Content Security Policy|Refused to/i.test(msg.text())) violations.push(msg.text());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  // Self-hosted fonts loaded from our own origin.
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"'))).toBe(true);
  expect(violations).toEqual([]);
});
