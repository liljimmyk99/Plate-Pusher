import createClient from "openapi-fetch";
import { ApiError } from "../api/errors";
import type { paths } from "../api/schema.gen";
import type { AuthService, LoginResult } from "./types";

const STORAGE_KEY = "plate-pusher.session-token";

export interface ApiAuthOptions {
  baseUrl?: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** For tests. Defaults to `localStorage`. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

/**
 * The real AuthService: calls `/v1/auth/*` and keeps the session token in `localStorage` (30-day
 * session, web/AGENTS.md). Only this file touches the token. It uses its own plain client, because
 * `auth/login` is sent without a token and a wrong current password (401 `invalid_credentials`)
 * must not sign anyone out.
 *
 * @param opts - The API's base URL, and stand-ins for `fetch` and storage.
 * @returns The auth service.
 */
export function createApiAuth(opts: ApiAuthOptions = {}): AuthService {
  const client = createClient<paths>({
    baseUrl: opts.baseUrl ?? appOrigin(),
    // Resolve the global lazily so tests can stub it after this is created.
    fetch: (req) => (opts.fetch ?? globalThis.fetch)(req),
  });
  const storage = opts.storage ?? safeLocalStorage();

  /**
   * Reads the stored token.
   *
   * @returns The token, or null when there is none or storage is blocked.
   */
  const read = () => {
    try {
      return storage?.getItem(STORAGE_KEY) ?? null;
    } catch {
      return null;
    }
  };
  /**
   * Stores the token, or removes it.
   *
   * @param token - The new token, or null to forget it.
   */
  const write = (token: string | null) => {
    try {
      if (token) storage?.setItem(STORAGE_KEY, token);
      else storage?.removeItem(STORAGE_KEY);
    } catch {
      // Storage blocked: the session lasts until the page closes.
    }
  };
  /**
   * The header that authenticates a request.
   *
   * @returns The bearer header, with the stored token.
   */
  const bearer = () => ({ Authorization: `Bearer ${read() ?? ""}` });

  /**
   * Runs a request and turns any failure into an ApiError.
   *
   * @param run - Starts the request.
   * @returns The response's data.
   */
  async function call<T>(
    run: () => Promise<{ data?: T; error?: unknown; response: Response }>,
  ): Promise<T> {
    let result;
    try {
      result = await run();
    } catch (err) {
      throw ApiError.network(err);
    }
    const { data, error, response } = result;
    if (!response.ok || error !== undefined) {
      throw ApiError.fromResponse(response.status, error, response.headers);
    }
    return data as T;
  }

  return {
    getToken: read,
    /**
     * Signs in and stores the new session's token.
     *
     * @param username - The username.
     * @param password - The password.
     * @returns The sign-in result, with the token and whether the password must change.
     */
    async signIn(username, password) {
      const result: LoginResult = await call(() =>
        client.POST("/v1/auth/login", { body: { username, password } }),
      );
      write(result.token);
      return result;
    },
    /**
     * Changes the password. The server revokes the old session, so the new token it answers with is
     * stored.
     *
     * @param currentPassword - The password being replaced.
     * @param newPassword - The new password.
     */
    async changePassword(currentPassword, newPassword) {
      const result = await call(() =>
        client.POST("/v1/auth/password", {
          headers: bearer(),
          body: { current_password: currentPassword, new_password: newPassword },
        }),
      );
      write(result.token);
    },
    /** Forgets the token here first, then revokes the session on the server if it can be reached. */
    async signOut() {
      const token = read();
      write(null);
      if (!token) return;
      try {
        await client.POST("/v1/auth/logout", { headers: { Authorization: `Bearer ${token}` } });
      } catch {
        // Signed out here either way; the session expires on the server.
      }
    },
    /** Forgets the stored token without telling the server. */
    clearToken: () => write(null),
  };
}

/**
 * `localStorage`, which throws on access in browsers that block storage.
 *
 * @returns The storage, or undefined when it is blocked.
 */
function safeLocalStorage(): ApiAuthOptions["storage"] {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * This page's origin plus the path the app is served under (no trailing slash).
 *
 * @returns The base URL for API calls.
 */
function appOrigin(): string {
  return window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, "");
}
