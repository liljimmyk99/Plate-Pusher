/**
 * M5 gate: security headers, body limits and rate limits on the stack, served
 * through the app's real site block from /deploy (docs/security.md, issue #61).
 */
import { expect, test } from "../support/fixtures";
import { Api, BASE_URL, HSTS_URL } from "../support/stack";

const CSP =
  "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; font-src 'self'; " +
  "img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const HEADERS: Record<string, string> = {
  "content-security-policy": CSP,
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

for (const path of ["/", "/assets/does-not-exist.js", "/healthz", "/v1/me"]) {
  test(`every security header is sent on ${path}`, async ({ request }) => {
    const res = await request.get(`${HSTS_URL}${path}`);
    const h = res.headers();
    for (const [name, value] of Object.entries(HEADERS)) expect(h[name], name).toBe(value);
    expect(h["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    expect(h["server"]).toBeUndefined();
    expect(h["via"]).toBeUndefined();
    if (path === "/healthz" || path.startsWith("/v1/")) expect(h["cache-control"]).toBe("no-store");
  });
}

test("plain HTTP is not served", async ({ request }) => {
  // The stack only listens for TLS; a plain-HTTP request to the TLS port fails.
  const res = await request.get(`${BASE_URL.replace("https:", "http:")}/healthz`).catch(() => null);
  expect(res === null || res.status() >= 400).toBe(true);
});

test("a body over the API's cap is refused with 413 before any work", async ({ account }) => {
  const api = await Api.as(account);
  const big = { name: "Generic Press", how_to: "x".repeat(2 * 1024 * 1024) };
  const res = await api.json("POST", "/v1/exercises", big, 413).catch((e) => e as Error);
  expect(res).not.toBeInstanceOf(Error);
  expect(res).toMatchObject({ error: { code: "request_too_large" } });
  await api.dispose();
});

test("an oversized request without a token is refused with 413, not 401", async ({ request }) => {
  const res = await request.post("/v1/auth/login", {
    data: { username: "nobody", password: "y".repeat(2 * 1024 * 1024) },
  });
  expect(res.status()).toBe(413);
});

test("the expensive routes are rate limited per user with Retry-After", async ({ account }) => {
  // Exports share the per-user "expensive" limit (burst 5), which the e2e
  // stack does not raise.
  const api = await Api.as(account);
  const statuses: number[] = [];
  let retryAfter: string | undefined;
  for (let i = 0; i < 8; i++) {
    const res = await api.get("/v1/exports/status");
    statuses.push(res.status());
    if (res.status() === 429) {
      retryAfter = res.headers()["retry-after"];
      expect(await res.json()).toMatchObject({ error: { code: "rate_limited" } });
      break;
    }
  }
  expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
  expect(statuses.at(-1)).toBe(429);
  expect(Number(retryAfter)).toBeGreaterThan(0);
  await api.dispose();
});

test("no server file, secret or source map is served", async ({ request }) => {
  // The SPA fallback answers unknown paths with index.html; none of these may
  // return its own content (docs/security.md, Exposure audit).
  const index = await (await request.get("/")).text();
  const js = /src="(\/assets\/index-[^"]+\.js)"/.exec(index)![1];
  for (const path of ["/.env", "/.env.example", "/.git/config", "/package.json", "/package-lock.json", "/Caddyfile", "/Dockerfile", "/vite.config.ts", "/src/main.tsx", `${js}.map`]) {
    const res = await request.get(path);
    if (res.status() === 404) continue;
    expect(res.status(), path).toBe(200);
    expect(res.headers()["content-type"], path).toContain("text/html");
    expect(await res.text(), path).toBe(index);
  }
  const bundle = await (await request.get(js)).text();
  expect(bundle).not.toContain("sourceMappingURL");
  expect(bundle).not.toMatch(/AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY/);
});
