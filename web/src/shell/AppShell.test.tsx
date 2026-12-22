import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ApiProvider, createApiClient, meQueryKey, type Schemas } from "../api";
import { AppRoutes } from "../App";
import { createSession } from "../auth";
import { SessionProvider } from "../auth/SessionProvider";
import { fakeAuth, testMe } from "../test/fakeAuth";
import { initials } from "./me";

const member: Schemas["Me"] = { ...testMe };
const admin: Schemas["Me"] = {
  id: "2",
  username: "alex",
  display_name: "Alex Lee",
  role: "admin",
  must_change_password: false,
  onboarded: false,
};

const NAV_ORDER = ["Today", "Routines", "Exercises", "History", "Search", "Analytics", "Import"];

/**
 * Renders the app's routes inside the shell, signed in.
 * @param props - `me`, the user; `path`, the path to open; and `inProgress`, whether a workout is
 *   in progress.
 * @returns The fake sign-in service and a userEvent instance.
 */
function renderShell({ me = member, path = "/", inProgress = false }: { me?: Schemas["Me"]; path?: string; inProgress?: boolean } = {}) {
  const auth = fakeAuth("test-token");
  const session = createSession(auth);
  const api = createApiClient({
    baseUrl: "http://api.test",
    getToken: auth.getToken,
    onSessionError: session.end,
    fetch: vi.fn(async (req: Request) =>
      Response.json(
        req.url.endsWith("/v1/workouts/current") ? { workout: inProgress ? { id: "w1", entries: [] } : null } : me,
      ),
    ) as unknown as typeof fetch,
  });
  // AuthGate has loaded /v1/me before the shell renders.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  queryClient.setQueryData(meQueryKey, me);

  const ui = (
    <SessionProvider session={session}>
      <ApiProvider client={api} queryClient={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </ApiProvider>
    </SessionProvider>
  );
  render(ui);
  return { auth, user: userEvent.setup() };
}

/**
 * Finds the main navigation.
 * @returns The dock or tab bar.
 */
const nav = () => screen.getByRole("navigation", { name: "Main" });

/**
 * Finds the page's main heading (level 1).
 * @returns The heading.
 */
const heading = () => screen.getByRole("heading", { level: 1 });

/**
 * Finds the avatar button. `hidden`: Radix hides the rest of the page from assistive tech while the
 * menu is open.
 * @returns The button.
 */
const profileButton = () => screen.getByRole("button", { name: /^Account menu for/, hidden: true });

/**
 * Opens the account menu from the keyboard.
 * @param user - The userEvent instance.
 * @returns The menu.
 */
async function openProfileMenu(user: ReturnType<typeof userEvent.setup>) {
  profileButton().focus();
  await user.keyboard("{Enter}");
  return screen.findByRole("menu", { name: "Account" });
}

beforeEach(() => localStorage.clear());

describe("the dock", () => {
  it("lists the seven screens in order and lands on Today", () => {
    renderShell();
    const links = within(nav()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(NAV_ORDER);
    expect(heading()).toHaveTextContent("Today");
    expect(within(nav()).getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    expect(document.title).toBe("Today · Plate Pusher");
  });

  it("navigates by keyboard and moves aria-current and focus", async () => {
    const { user } = renderShell();
    within(nav()).getByRole("link", { name: "Routines" }).focus();
    await user.keyboard("{Enter}");

    expect(heading()).toHaveTextContent("Routines");
    expect(heading()).toHaveFocus();
    expect(within(nav()).getByRole("link", { name: "Routines" })).toHaveAttribute("aria-current", "page");
    // Today is "/": it must not stay current on every other page.
    expect(within(nav()).getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });

  it("shows a not-found page for unknown addresses", () => {
    renderShell({ path: "/nowhere" });
    expect(heading()).toHaveTextContent("Page not found");
    expect(screen.getByRole("link", { name: "Go to Today" })).toHaveAttribute("href", "/");
  });
});

describe('the "/" shortcut', () => {
  /**
   * Finds the search box.
   * @returns The box.
   */
  const box = () => screen.getByRole("searchbox", { name: "Search exercises, routines and workouts" });

  it("goes to Search with the box focused, and refocuses it there", async () => {
    const { user } = renderShell();
    await user.keyboard("/");
    expect(heading()).toHaveTextContent("Search");
    expect(box()).toHaveFocus();
    expect(box()).toHaveValue("");

    box().blur();
    await user.keyboard("/");
    expect(box()).toHaveFocus();
  });

  it("is ignored while typing, with a menu or dialog open, and with modifiers", async () => {
    const { user } = renderShell({ path: "/settings" });
    await user.keyboard("{Control>}/{/Control}{Meta>}/{/Meta}{Alt>}/{/Alt}");
    expect(heading()).toHaveTextContent("Settings");

    await user.type(screen.getByLabelText("Display name"), "/");
    expect(heading()).toHaveTextContent("Settings");

    await openProfileMenu(user);
    await user.keyboard("/");
    expect(screen.queryByRole("searchbox", { hidden: true })).not.toBeInTheDocument();
  });
});

describe("keyboard shortcuts", () => {
  it("goes to screens with two keys, and opens the list with ?", async () => {
    const { user } = renderShell();
    await user.keyboard("gs");
    expect(heading()).toHaveTextContent("Search");
    (document.activeElement as HTMLElement).blur();
    await user.keyboard("?");
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    // Nothing moves behind the open dialog.
    await user.keyboard("gr");
    await user.keyboard("{Escape}");
    expect(heading()).toHaveTextContent("Search");
  });
});

describe("phone width", () => {
  const desktop = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = (query: string) =>
      ({
        matches: query === "(max-width: 767px)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList;
  });
  afterEach(() => {
    window.matchMedia = desktop;
  });

  /**
   * Lists the links in the tab bar.
   * @returns The links, in order.
   */
  const tabs = () => within(nav()).getAllByRole("link");
  /**
   * Finds a link in the tab bar.
   * @param name - The link's name.
   * @returns The link.
   */
  const tab = (name: string) => within(nav()).getByRole("link", { name });

  it("has a tab bar with Start in the middle, opening the Start sheet", () => {
    renderShell({ path: "/routines" });
    expect(tabs().map((l) => l.textContent)).toEqual(["Today", "Routines", "History", "More"]);
    expect(within(nav()).getByRole("button", { name: "Start" })).toHaveAttribute("aria-haspopup", "dialog");
    expect(tab("Routines")).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: /^Account menu/ })).not.toBeInTheDocument();
  });

  it("reads Resume and opens the workout while one is in progress", async () => {
    renderShell({ inProgress: true });
    expect(await within(nav()).findByRole("link", { name: "Resume" })).toHaveAttribute("href", "/workout");
  });

  it("lists the other screens on More, which stays the active tab there", async () => {
    const { user, auth } = renderShell({ path: "/more" });
    const main = screen.getByRole("main");
    /**
     * Lists where the page's links go.
     * @returns Each link's `href`, in order.
     */
    const links = () => within(main).getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(links()).toEqual(["/exercises", "/search", "/analytics", "/import", "/settings"]);

    await user.click(within(main).getByRole("link", { name: /^Exercises/ }));
    expect(heading()).toHaveTextContent("Exercises");
    expect(tab("More")).toHaveAttribute("aria-current", "page");
    expect(tab("Today")).not.toHaveAttribute("aria-current");

    await user.click(tab("More"));
    await user.click(screen.getByRole("button", { name: /^Sign out/ }));
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("offers Admin on More to admins", () => {
    renderShell({ me: admin, path: "/more" });
    expect(screen.getByRole("link", { name: /^Admin/ })).toHaveAttribute("href", "/settings/admin");
  });
});

describe("account menu", () => {
  it("shows the name and role, and the member's items (no Admin)", async () => {
    const { user } = renderShell();
    expect(profileButton()).toHaveAttribute("aria-haspopup", "menu");
    expect(profileButton()).toHaveAttribute("aria-expanded", "false");

    const menu = await openProfileMenu(user);
    expect(profileButton()).toHaveAttribute("aria-expanded", "true");
    expect(within(menu).getByText("@sam · Member")).toBeInTheDocument();
    const items = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Settings", "Sign out"]);
    expect(within(menu).queryByRole("menuitem", { name: /admin/i })).not.toBeInTheDocument();
  });

  it("offers Admin to admins", async () => {
    const { user } = renderShell({ me: admin });
    expect(profileButton().querySelector("[data-initials]")).toHaveAttribute("data-initials", "AL");
    const menu = await openProfileMenu(user);
    expect(within(menu).getByText("@alex · Admin")).toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: /^Admin/ }));
    expect(heading()).toHaveTextContent("Settings");
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("hides Admin from members who type its address", () => {
    renderShell({ path: "/admin" });
    expect(heading()).toHaveTextContent("Page not found");
  });

  it("opens Settings from the menu and with the keyboard shortcut, and marks the button active there", async () => {
    const { user } = renderShell();
    const menu = await openProfileMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "Settings" }));
    expect(heading()).toHaveTextContent("Settings");
    expect(profileButton()).toHaveAttribute("data-active-page", "true");
    expect(screen.getByRole("region", { name: "Password & sign-in" })).toBeInTheDocument();

    await user.click(within(nav()).getByRole("link", { name: "Import" }));
    expect(heading()).toHaveTextContent("Import");
    expect(profileButton()).not.toHaveAttribute("data-active-page");
    await user.keyboard("{Control>},{/Control}");
    expect(heading()).toHaveTextContent("Settings");
  });

  it("closes with Escape and returns focus to the avatar", async () => {
    const { user } = renderShell();
    await openProfileMenu(user);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(profileButton()).toHaveFocus();
  });

  it("signs out, which revokes the session", async () => {
    const { user, auth } = renderShell();
    const menu = await openProfileMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });
});

describe("initials", () => {
  it.each([
    ["Alex Lee", "AL"],
    ["sam", "S"],
    ["Mary Ann Smith", "MS"],
    ["  ", "?"],
  ])("%s → %s", (name, want) => expect(initials(name)).toBe(want));
});
