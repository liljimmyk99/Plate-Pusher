import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Brand } from "../components/Brand";

/**
 * Full-screen dark panel with the logo: the splash and the few auth dead ends.
 *
 * @param props - The message and buttons, as `children`.
 * @returns The screen.
 */
export function StatusScreen({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-7 bg-sidebar px-4 py-8 text-center text-sidebar-foreground">
      <Brand size="lg" />
      {children}
    </main>
  );
}

/**
 * A short explanation on the status screen, in muted text.
 *
 * @param props - The text as `children`, and `role="alert"` when it reports a failure.
 * @returns The paragraph.
 */
export function StatusMessage({ children, role }: { children: ReactNode; role?: "alert" }) {
  return (
    <p role={role} className="m-0 max-w-[420px] text-base leading-normal text-sidebar-muted-foreground">
      {children}
    </p>
  );
}

/**
 * Buttons under a status message, centred and wrapping.
 *
 * @param props - The buttons, as `children`.
 * @returns The row of buttons.
 */
export function StatusActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-center gap-3">{children}</div>;
}

/**
 * Shown while `GET /v1/me` checks the stored session token.
 *
 * @returns The splash screen.
 */
export function Splash() {
  return (
    <StatusScreen>
      <div role="status" className="flex items-center gap-3.5 text-base font-semibold text-sidebar-muted-foreground">
        <LoaderCircle aria-hidden="true" className="size-9 text-brand-on-sidebar motion-safe:animate-spin" />
        Checking your session…
      </div>
    </StatusScreen>
  );
}
