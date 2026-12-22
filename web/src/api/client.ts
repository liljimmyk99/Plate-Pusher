import createClient from "openapi-fetch";
import { ApiError, isSessionError } from "./errors";
import type { paths } from "./schema.gen";

/** Returns the stored session token, or null when signed out. */
export type TokenGetter = () => string | null | Promise<string | null>;

export interface ApiClientOptions {
  getToken: TokenGetter;
  /**
   * Called once per failed request when the session is unusable: 401
   * `unauthenticated` or `session_expired` (the app signs the user out), or 403
   * `password_change_required` (the app routes to Change password).
   * There is no token refresh and no retry. `admin_required` is left to the caller.
   */
  onSessionError?: (err: ApiError) => void;
  /** Defaults to this page's origin; the reverse proxy (or Vite in dev) routes `/v1` to the API. */
  baseUrl?: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * A typed client for every route in `api/openapi.yaml`.
 *
 * @param opts - Where the token comes from, what to do on a session error, and test overrides.
 * @returns The client.
 */
export function createApiClient(opts: ApiClientOptions) {
  return createClient<paths>({
    baseUrl: opts.baseUrl ?? appOrigin(),
    fetch: authFetch(opts),
  });
}

/**
 * Wraps `fetch` to send the session token and report session errors.
 *
 * @param options - The client's options.
 * @returns A `fetch` for openapi-fetch to use.
 */
function authFetch({ getToken, onSessionError, fetch: baseFetch }: ApiClientOptions) {
  /**
   * Sends a request with the test override or the global `fetch`, looked up on each call so tests
   * can stub it after the client is created.
   *
   * @param req - The request.
   * @returns The response.
   */
  const send = (req: Request) => (baseFetch ?? globalThis.fetch)(req);

  return async (request: Request): Promise<Response> => {
    const response = await send(withToken(request, await getToken()));

    if (onSessionError && (response.status === 401 || response.status === 403)) {
      const err = ApiError.fromResponse(response.status, await readJson(response.clone()));
      if (response.status === 401 || isSessionError(err)) onSessionError(err);
    }
    return response;
  };
}

/**
 * Adds the bearer token to a request.
 *
 * @param request - The request.
 * @param token - The session token, or null when signed out.
 * @returns A copy with the header, or the request itself without a token.
 */
function withToken(request: Request, token: string | null): Request {
  if (!token) return request;
  const headers = new Headers(request.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return new Request(request, { headers });
}

/**
 * Reads a response's JSON body.
 *
 * @param response - The response; its body is used up.
 * @returns The parsed body, or undefined when it isn't JSON.
 */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * Turns an openapi-fetch call into data-or-throw, the shape TanStack Query wants. Non-2xx responses
 * throw an ApiError with the server's code; network failures throw an ApiError with code
 * `network_error`. Aborts are rethrown untouched.
 *
 * @param call - The openapi-fetch call in flight.
 * @returns The response's data.
 */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  let result: Awaited<typeof call>;
  try {
    result = await call;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw ApiError.network(err);
  }
  const { data, error, response } = result;
  if (!response.ok || error !== undefined) {
    throw ApiError.fromResponse(response.status, error, response.headers);
  }
  return data as T;
}

/**
 * This page's origin plus the path the app is served under (no trailing slash).
 *
 * @returns The base URL for API calls.
 */
function appOrigin(): string {
  return window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, "");
}
