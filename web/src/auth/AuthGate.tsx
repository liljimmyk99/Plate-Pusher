import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage, isSessionError, useMe, ApiError } from "../api";
import { useSession, useSessionState } from "./context";
import { ChangePasswordScreen } from "./ChangePasswordScreen";
import { OnboardingScreen } from "./OnboardingScreen";
import { SignInScreen } from "./SignInScreen";
import { Splash, StatusActions, StatusMessage, StatusScreen } from "./StatusScreen";

/**
 * Renders the app only for a signed-in user: the sign-in screen when signed out; otherwise the
 * splash while `GET /v1/me` checks the stored token, then the forced Change password page if the
 * password must change, then the app. A 401 from any request signs the user out (see
 * `Session.end`).
 *
 * @param props - The signed-in app, as `children`.
 * @returns The app, or the screen the session calls for.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const state = useSessionState();
  const queryClient = useQueryClient();

  // Nothing fetched for one user may survive into the next session.
  useEffect(() => {
    if (state.status === "signed_out") queryClient.clear();
  }, [state.status, queryClient]);

  if (state.status === "signed_out") return <SignInScreen notice={state.notice} />;
  return <CheckedSession mustChange={state.mustChange}>{children}</CheckedSession>;
}

/**
 * The signed-in half of the gate: loads `/v1/me`, then shows the forced Change password page, the
 * first sign-in split choice or the app.
 *
 * @param props - Whether the password must change first, and the app as `children`.
 * @returns Whichever screen the user's account calls for.
 */
function CheckedSession({ mustChange, children }: { mustChange: boolean; children: ReactNode }) {
  const me = useMe();
  const queryClient = useQueryClient();
  if (me.isSuccess) {
    if (mustChange || me.data.must_change_password) {
      return <ChangePasswordScreen onChanged={() => void queryClient.invalidateQueries()} />;
    }
    // First sign-in: choose a split before anything else (use case 14).
    if (!me.data.onboarded) return <OnboardingScreen />;
    return <>{children}</>;
  }
  // A session error is already signing us out; keep the splash up until it does.
  if (me.isPending || (me.error instanceof ApiError && isSessionError(me.error))) return <Splash />;
  return <MeFailed error={me.error} retry={() => void me.refetch()} />;
}

/**
 * `/v1/me` failed for a reason other than the session (network, server error).
 *
 * @param props - The error, and `retry`, which loads `/v1/me` again.
 * @returns The message with Try again and Sign out.
 */
function MeFailed({ error, retry }: { error: unknown; retry: () => void }) {
  const session = useSession();
  const [signingOut, setSigningOut] = useState(false);
  return (
    <StatusScreen>
      <StatusMessage role="alert">{errorMessage(error)}</StatusMessage>
      <StatusActions>
        <Button type="button" onClick={retry}>
          Try again
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true);
            session.signOut().catch(() => setSigningOut(false));
          }}
        >
          Sign out
        </Button>
      </StatusActions>
    </StatusScreen>
  );
}
