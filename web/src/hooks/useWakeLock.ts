import { useEffect } from "react";

type Sentinel = { release: () => Promise<void> };
type WakeLockApi = { request: (type: "screen") => Promise<Sentinel> };

/**
 * Keeps the screen awake while `on` (web/AGENTS.md "Workout"): the Wake Lock
 * API where the browser has it, ignored where it doesn't. The browser drops
 * the lock when the tab is hidden, so it is asked for again on return.
 */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!on || !api) return;
    let sentinel: Sentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      api.request("screen").then(
        (s) => {
          if (cancelled) void s.release().catch(() => undefined);
          else sentinel = s;
        },
        () => undefined, // refused (battery saver, permissions): logging still works
      );
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release().catch(() => undefined);
    };
  }, [on]);
}
