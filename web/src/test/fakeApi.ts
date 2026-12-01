/**
 * A fake API for component tests: routes like "GET /v1/exercises/:id" map
 * to handlers that return a JSON body (status 200), a [status, body] pair,
 * or a Response. Every request is recorded with its parsed JSON body.
 */
export type FakeRequest = { method: string; path: string; params: Record<string, string>; query: URLSearchParams; body: unknown };
export type FakeHandler = (req: FakeRequest) => unknown;

export function fakeApi(routes: Record<string, FakeHandler | unknown>) {
  const calls: FakeRequest[] = [];
  const compiled = Object.entries(routes).map(([key, handler]) => {
    const [method, pattern] = key.split(" ");
    const names: string[] = [];
    const re = new RegExp(
      "^" + pattern.replace(/:[a-z_]+/g, (m) => (names.push(m.slice(1)), "([^/]+)")) + "$",
    );
    return { method, re, names, handler };
  });
  const fetch = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    const text = await input.text();
    // A multipart upload isn't JSON: record that it was one (the form is read in the test with `uploads`).
    const multipart = (input.headers.get("content-type") ?? "").startsWith("multipart/form-data");
    const body = multipart ? { multipart: text } : text ? JSON.parse(text) : undefined;
    for (const r of compiled) {
      const m = r.re.exec(url.pathname);
      if (r.method !== input.method || !m) continue;
      const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
      const req = { method: input.method, path: url.pathname, params, query: url.searchParams, body };
      calls.push(req);
      const out = typeof r.handler === "function" ? (r.handler as FakeHandler)(req) : r.handler;
      if (out instanceof Response) return out;
      if (Array.isArray(out) && out.length === 2 && typeof out[0] === "number") {
        return out[0] === 204 ? new Response(null, { status: 204 }) : Response.json(out[1], { status: out[0] });
      }
      return out === undefined ? new Response(null, { status: 204 }) : Response.json(out);
    }
    return Response.json({ error: { code: "not_found", message: `No fake for ${input.method} ${url.pathname}` } }, { status: 404 });
  });
  const called = (method: string, path: string | RegExp) =>
    calls.filter((c) => c.method === method && (typeof path === "string" ? c.path === path : path.test(c.path)));
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls, called };
}
