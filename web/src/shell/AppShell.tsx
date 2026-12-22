import { useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import { useIsMobile } from "@/hooks/use-mobile";
import { ShortcutsHost } from "../shortcuts/ShortcutsHost";
import { Dock } from "./Dock";
import { TabBar } from "./TabBar";

/**
 * The frame every signed-in screen lives in: fluid main content with the floating dock, or the tab
 * bar below 768px. `data-app-shell` turns on the clearance that keeps them off the content
 * (index.css).
 *
 * @returns The frame around the current route.
 */
export function AppShell() {
  const mobile = useIsMobile();
  const mainRef = useMainFocusOnNavigation();
  const toastOffset = { bottom: "var(--nav-clearance)" };

  return (
    <div data-app-shell className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="absolute top-2 left-2 z-[100] -translate-y-[200%] rounded-md bg-card px-4 py-2 font-semibold text-link focus:translate-y-0 inline-flex min-h-11 items-center"
      >
        Skip to content
      </a>
      {/* min-w-0 lets wide cards scroll inside themselves, never the page. */}
      <main
        id="main"
        tabIndex={-1}
        ref={mainRef}
        className="min-w-0 flex-1 px-[clamp(1rem,4vw,2.5rem)] pt-8 pb-[calc(var(--nav-clearance)+1.5rem)] focus:outline-none"
      >
        <Outlet />
      </main>
      {mobile ? <TabBar /> : <Dock />}
      <ShortcutsHost />
      <Toaster offset={toastOffset} mobileOffset={toastOffset} />
    </div>
  );
}

/**
 * After moving to another page, focus its heading so keyboard and screen reader users land on the
 * new content. Not on first load, nor when the navigation asked the page to focus something itself
 * ("/" to Search).
 *
 * @returns The ref to put on the main element.
 */
function useMainFocusOnNavigation() {
  const { pathname, state } = useLocation();
  const previous = useRef(pathname);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    if ((state as { focus?: boolean } | null)?.focus) return;
    const main = mainRef.current;
    (main?.querySelector<HTMLElement>("h1[tabindex]") ?? main)?.focus();
  }, [pathname, state]);

  return mainRef;
}
