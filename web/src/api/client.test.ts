import { createApiClient, unwrap, type TokenGetter } from "./client";
import { ApiError } from "./errors";

const BASE = "http://api.test";

/**
 * Builds a JSON response.
 * @param status - The HTTP status.
 * @param body - The value to send as JSON.
 * @returns The response.
 */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Builds the API's error body.
 * @param code - The error code.
 * @param message - The error message.
 * @returns The body.
 */
const errorBody = (code: string, message = "msg") => ({ error: { code, message } });

const me = {
  id: "1",
  username: "sam",
  email: null,
  display_name: "Test User",
  role: "member",
  must_change_password: false,
};

/**
 * Creates an API client over a fake fetch.
 * @param responses - The answers to give, in order; an Error is thrown instead.
 * @param getToken - Supplies the session token.
 * @returns The client, the requests it sent, and the fetch, session-error and token spies.
 */
function setup(responses: Array<Response | Error>, getToken: TokenGetter = () => "tok-1") {
  const seen: Request[] = [];
  const fetchMock = vi.fn(async (req: Request) => {
    seen.push(req);
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  });
  const onSessionError = vi.fn();
  const getTokenSpy = vi.fn(getToken);
  const api = createApiClient({
    baseUrl: BASE,
    getToken: getTokenSpy,
    onSessionError,
    fetch: fetchMock as unknown as typeof fetch,
  });
  return { api, seen, fetchMock, onSessionError, getToken: getTokenSpy };
}

describe("createApiClient", () => {
  it("makes a typed call to /v1/me with the bearer token", async () => {
    const { api, seen } = setup([json(200, me)]);

    const data = await unwrap(api.GET("/v1/me"));

    // Typed: role is "admin" | "member".
    const role: "admin" | "member" = data.role;
    expect(role).toBe("member");
    expect(data).toEqual(me);
    expect(seen[0].url).toBe(`${BASE}/v1/me`);
    expect(seen[0].headers.get("Authorization")).toBe("Bearer tok-1");
  });

  it("sends no Authorization header when signed out", async () => {
    const { api, seen } = setup([json(200, { status: "ok", version: "0", uptime_seconds: 1 })], () => null);
    await unwrap(api.GET("/healthz"));
    expect(seen[0].headers.has("Authorization")).toBe(false);
  });

  it("does not refresh or retry a 401: it reports it as a session error", async () => {
    const { api, seen, getToken, onSessionError } = setup([
      json(401, errorBody("unauthenticated", "token expired")),
    ]);

    const err = await unwrap(api.GET("/v1/me")).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: "unauthenticated", message: "token expired" });
    expect(seen).toHaveLength(1);
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(onSessionError).toHaveBeenCalledTimes(1);
    expect(onSessionError.mock.calls[0][0]).toMatchObject({ code: "unauthenticated" });
  });

  it("reports session_expired as a session error", async () => {
    const { api, seen, onSessionError } = setup([json(401, errorBody("session_expired"))]);

    await expect(unwrap(api.GET("/v1/me"))).rejects.toMatchObject({ status: 401, code: "session_expired" });

    expect(seen).toHaveLength(1);
    expect(onSessionError).toHaveBeenCalledTimes(1);
    expect(onSessionError.mock.calls[0][0]).toMatchObject({ code: "session_expired" });
  });

  it("reports password_change_required so the app can route to Change password", async () => {
    const { api, onSessionError } = setup([json(403, errorBody("password_change_required"))]);
    await expect(unwrap(api.GET("/v1/me"))).rejects.toMatchObject({ code: "password_change_required" });
    expect(onSessionError).toHaveBeenCalledTimes(1);
    expect(onSessionError.mock.calls[0][0]).toMatchObject({ code: "password_change_required" });
  });

  it("leaves admin_required to the caller", async () => {
    const { api, onSessionError } = setup([json(403, errorBody("admin_required"))]);
    await expect(unwrap(api.GET("/v1/me"))).rejects.toMatchObject({
      status: 403,
      code: "admin_required",
    });
    expect(onSessionError).not.toHaveBeenCalled();
  });

  it("maps the standard error body, including details", async () => {
    const details = [{ field: "new_password", issue: "at least 12 characters" }];
    const { api } = setup([
      json(400, { error: { code: "weak_password", message: "Use at least 12 characters.", details } }),
    ]);

    await expect(
      unwrap(api.POST("/v1/auth/password", { body: { current_password: "x", new_password: "short" } })),
    ).rejects.toMatchObject({
      status: 400,
      code: "weak_password",
      message: "Use at least 12 characters.",
      details,
    });
  });

  it("handles a non-JSON error response", async () => {
    const { api } = setup([new Response("<html>Bad gateway</html>", { status: 502 })]);
    await expect(unwrap(api.GET("/v1/me"))).rejects.toMatchObject({
      status: 502,
      code: "unexpected_response",
    });
  });

  it("turns a fetch failure into a network_error", async () => {
    const { api } = setup([new TypeError("Failed to fetch")]);
    await expect(unwrap(api.GET("/v1/me"))).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("returns undefined for 204 responses", async () => {
    const { api } = setup([new Response(null, { status: 204 })]);
    await expect(unwrap(api.POST("/v1/auth/logout"))).resolves.toBeUndefined();
  });
});
