import type { ApiError } from "../api";
import type { AuthService } from "./types";

/** Why the user was signed out, shown on the sign-in screen. */
export type SessionNotice = { kind: "expired" };

export type SessionState =
  | { status: "signed_out"; notice: SessionNotice | null }
  /** `mustChange`: an admin set the password, so only Change password and Sign out work. */
  | { status: "signed_in"; mustChange: boolean };

export interface Session {
  readonly auth: AuthService;
  getState(): SessionState;
  subscribe(listener: () => void): () => void;
  signIn(username: string, password: string): Promise<void>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /**
   * The API client's `onSessionError`: 401 `unauthenticated` / `session_expired`
   * signs out and says why; 403 `password_change_required` routes to Change password.
   */
  end(err: ApiError): void;
  signOut(): Promise<void>;
  /** Drops the sign-out notice (when the user starts another attempt). */
  clearNotice(): void;
}

/**
 * The auth state the UI renders from: signed out (with an optional notice) or signed in. Created
 * once, outside React; read with `useSession()`. A stored token counts as signed in until `GET
 * /v1/me` (in AuthGate) says otherwise.
 *
 * @param auth - The service that talks to the API and keeps the token.
 * @returns The session store.
 */
export function createSession(auth: AuthService): Session {
  let state: SessionState = auth.getToken()
    ? { status: "signed_in", mustChange: false }
    : { status: "signed_out", notice: null };
  const listeners = new Set<() => void>();

  /**
   * Replaces the state and tells every subscriber.
   *
   * @param next - The new state.
   */
  const set = (next: SessionState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  return {
    auth,
    /**
     * The current auth state.
     *
     * @returns The state, the same object until it changes.
     */
    getState: () => state,
    /**
     * Calls `listener` after every change of state.
     *
     * @param listener - What to call.
     * @returns A function that stops the calls.
     */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /**
     * Signs in; the UI then shows the app, or Change password if an admin set the password.
     *
     * @param username - The username.
     * @param password - The password.
     */
    async signIn(username, password) {
      this.clearNotice();
      const result = await auth.signIn(username, password);
      set({ status: "signed_in", mustChange: result.must_change_password });
    },
    /**
     * Changes the password, which also lifts a forced change.
     *
     * @param currentPassword - The password being replaced.
     * @param newPassword - The new password.
     */
    async changePassword(currentPassword, newPassword) {
      await auth.changePassword(currentPassword, newPassword);
      set({ status: "signed_in", mustChange: false });
    },
    /**
     * Ends or restricts the session after an API error: a forced password change routes to Change
     * password; anything else signs out with the "expired" notice.
     *
     * @param err - The session error a request failed with.
     */
    end(err) {
      // Several requests can fail at once; the first one decides.
      if (state.status !== "signed_in") return;
      if (err.code === "password_change_required") {
        if (!state.mustChange) set({ status: "signed_in", mustChange: true });
        return;
      }
      auth.clearToken();
      set({ status: "signed_out", notice: { kind: "expired" } });
    },
    /** Signs out, with no notice on the sign-in screen. */
    async signOut() {
      await auth.signOut();
      set({ status: "signed_out", notice: null });
    },
    /** Drops the sign-out notice, if there is one. */
    clearNotice() {
      if (state.status === "signed_out" && state.notice) set({ status: "signed_out", notice: null });
    },
  };
}
