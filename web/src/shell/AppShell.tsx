import { Menu } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { useMe } from "../api";
import { Brand } from "../components/Brand";
import { displayName, initials } from "./me";
import { SETTINGS_PATH, TODAY_PATH } from "./navigation";
import { AccountMenuContent } from "./ProfileMenu";
import { readSidebarCollapsed, writeSidebarCollapsed } from "./sidebarPreference";
import { AppSidebar } from "./Sidebar";

/**
 * The frame every signed-in screen lives in: the sidebar (an icon rail when
 * collapsed, a sheet below 768px) plus fluid main content.
 */
export function AppShell() {
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useMainFocusOnNavigation();
  useSettingsShortcut();
  useSearchShortcut();

  const onOpenChange = (open: boolean) => {
    setCollapsed(!open);
    writeSidebarCollapsed(!open);
  };

  return (
    <SidebarProvider open={!collapsed} onOpenChange={onOpenChange}>
      <a
        href="#main"
        className="absolute top-2 left-2 z-[100] -translate-y-[200%] rounded-md bg-card px-4 py-2 font-semibold text-link focus:translate-y-0 inline-flex min-h-11 items-center"
      >
        Skip to content
      </a>
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PhoneTopBar />
        {/* min-w-0 lets wide cards scroll inside themselves, never the page. */}
        <main
          id="main"
          tabIndex={-1}
          ref={mainRef}
          className="min-w-0 flex-1 px-[clamp(1rem,4vw,2.5rem)] pt-8 pb-12 focus:outline-none"
        >
          <Outlet />
        </main>
      </div>
      <Toaster />
    </SidebarProvider>
  );
}

/**
 * Below 768px (design canvas, phone screens): the button that opens the
 * navigation sheet, the brand (a link to Today), and the signed-in user's initials, which open
 * the account menu (Settings, Admin, Sign out).
 */
function PhoneTopBar() {
  const { isMobile } = useSidebar();
  const me = useMe().data;
  if (!isMobile) return null;
  const name = displayName(me);
  return (
    <header className="flex items-center gap-2.5 px-3 pt-3 pb-2.5">
      <SidebarTrigger
        aria-label="Open navigation"
        aria-haspopup="dialog"
        className="size-11 rounded-lg bg-card text-foreground hover:bg-accent hover:text-foreground"
      >
        <Menu className="size-5" />
      </SidebarTrigger>
      <div className="min-w-0 flex-1">
        <Link
          to={TODAY_PATH}
          aria-label="Plate Pusher, go to Today"
          className="inline-flex min-h-11 max-w-full items-center rounded-md text-inherit no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Brand size="sm" />
        </Link>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account menu for ${name}`}
          className="flex size-11 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span
            aria-hidden="true"
            className="flex size-9 items-center justify-center rounded-full bg-accent text-meta font-semibold text-chart-3"
          >
            {initials(name)}
          </span>
        </DropdownMenuTrigger>
        <AccountMenuContent side="bottom" align="end" />
      </DropdownMenu>
    </header>
  );
}

/**
 * After moving to another page, focus its heading so keyboard and screen
 * reader users land on the new content. Not on first load, nor when the
 * navigation asked the page to focus something itself ("/" to Search).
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

/** ⌘, (Ctrl+, elsewhere) opens Settings, as the profile menu advertises. */
function useSettingsShortcut() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "," || event.altKey || event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      navigate(SETTINGS_PATH);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);
}

/** Typing in a field, or with a dialog or menu open: keys belong there. */
function typingOrModal(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
  return document.querySelector("[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']") !== null;
}

/** "/" jumps to Search with the box focused (use case 20). */
function useSearchShortcut() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (typingOrModal(event.target)) return;
      event.preventDefault();
      const box = document.getElementById("search-q");
      if (box) box.focus();
      else navigate("/search", { state: { focus: true } });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);
}
