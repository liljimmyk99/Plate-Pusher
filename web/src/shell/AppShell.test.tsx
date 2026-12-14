import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ApiProvider, createApiClient, meQueryKey, type Schemas } from "../api";
import { AppRoutes } from "../App";
import { createSession } from "../auth";
import { SessionProvider } from "../auth/SessionProvider";
import { PREFS_KEY } from "../lib/prefs";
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

function renderShell({ me = member, path = "/" }: { me?: Schemas["Me"]; path?: string } = {}) {
  const auth = fakeAuth("test-token");
  const session = createSession(auth);
  const api = createApiClient({
    baseUrl: "http://api.test",
    getToken: auth.getToken,
    onSessionError: session.end,
    fetch: vi.fn(async () => Response.json(me)) as unknown as typeof fetch,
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
  let result = render(ui);
  const remount = () => {
    result.unmount();
    result = render(ui);
  };
  return { auth, user: userEvent.setup(), remount };
}

const nav = () => screen.getByRole("navigation", { name: "Main" });
const heading = () => screen.getByRole("heading", { level: 1 });
// `hidden`: Radix hides the rest of the page from assistive tech while the menu is open.
const profileButton = () => screen.getByRole("button", { name: /^Account menu for/, hidden: true });

async function openProfileMenu(user: ReturnType<typeof userEvent.setup>) {
  profileButton().focus();
  await user.keyboard("{Enter}");
  return screen.findByRole("menu", { name: "Account" });
}

beforeEach(() => localStorage.clear());

describe("sidebar navigation", () => {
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

    await user.type(screen.getByLabelText("Current password"), "/");
    expect(heading()).toHaveTextContent("Settings");

    await openProfileMenu(user);
    await user.keyboard("/");
    expect(screen.queryByRole("searchbox", { hidden: true })).not.toBeInTheDocument();
  });
});

describe("collapsing the sidebar", () => {
  it("collapses by keyboard, keeps link names, and remembers the choice in prefs", async () => {
    const { user, remount } = renderShell();
    const toggle = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    toggle.focus();
    await user.keyboard("{Enter}");

    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    for (const name of NAV_ORDER) expect(within(nav()).getByRole("link", { name })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toMatchObject({ sidebarCollapsed: true });

    remount();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(document.cookie).toBe("");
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

  // The sheet hides the rest of the page from assistive tech while open, hence `hidden`.
  const openButton = () => screen.getByRole("button", { name: "Open navigation", hidden: true });

  it("opens the navigation in a sheet and closes it after picking a page", async () => {
    const { user } = renderShell();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /collapse sidebar/i })).not.toBeInTheDocument();
    expect(openButton()).toHaveAttribute("aria-expanded", "false");

    await user.click(openButton());
    const sheet = await screen.findByRole("dialog", { name: "Navigation" });
    expect(within(nav()).getAllByRole("link").map((link) => link.textContent)).toEqual(NAV_ORDER);
    expect(within(sheet).getByRole("button", { name: /Account menu for sam/ })).toBeInTheDocument();

    await user.click(within(nav()).getByRole("link", { name: "Import" }));
    expect(heading()).toHaveTextContent("Import");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("closes with Escape and returns focus to the menu button", async () => {
    const { user } = renderShell();
    await user.click(openButton());
    await screen.findByRole("dialog", { name: "Navigation" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(openButton()).toHaveFocus());
  });

  it("goes back to Today from the logo in the top bar", async () => {
    const { user } = renderShell({ path: "/routines" });
    expect(heading()).toHaveTextContent("Routines");
    await user.click(screen.getByRole("link", { name: "Plate Pusher, go to Today" }));
    expect(heading()).toHaveTextContent("Today");
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("opens the account menu from the avatar in the top bar", async () => {
    const { user } = renderShell({ me: admin });
    const avatar = screen.getByRole("button", { name: "Account menu for Alex Lee" });
    expect(avatar).toHaveTextContent("AL");
    expect(avatar).toHaveAttribute("aria-haspopup", "menu");

    await user.click(avatar);
    const menu = await screen.findByRole("menu", { name: "Account" });
    expect(within(menu).getByText("@alex · Admin")).toBeInTheDocument();
    const items = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Settings", "AdminAdmins only", "Sign out"]);

    await user.click(within(menu).getByRole("menuitem", { name: "Settings" }));
    expect(heading()).toHaveTextContent("Settings");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("profile menu", () => {
  it("shows the avatar, name and role, and the member's items (no Admin)", async () => {
    const { user } = renderShell();
    expect(profileButton()).toHaveAttribute("aria-haspopup", "menu");
    expect(profileButton()).toHaveAttribute("aria-expanded", "false");
    expect(profileButton()).toHaveTextContent("sam");
    expect(profileButton()).toHaveTextContent("Member");

    const menu = await openProfileMenu(user);
    expect(profileButton()).toHaveAttribute("aria-expanded", "true");
    expect(within(menu).getByText("@sam · Member")).toBeInTheDocument();
    const items = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Settings", "Sign out"]);
    expect(within(menu).queryByRole("menuitem", { name: /admin/i })).not.toBeInTheDocument();
  });

  it("offers Admin to admins", async () => {
    const { user } = renderShell({ me: admin });
    expect(profileButton()).toHaveTextContent("Alex Lee");
    expect(profileButton().querySelector("[data-initials]")).toHaveAttribute("data-initials", "AL");
    expect(profileButton()).toHaveTextContent("Admin");
    const menu = await openProfileMenu(user);
    expect(within(menu).getByText("@alex · Admin")).toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: /^Admin/ }));
    expect(heading()).toHaveTextContent("Admin");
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
    expect(screen.getByRole("region", { name: "Change password" })).toBeInTheDocument();

    await user.click(within(nav()).getByRole("link", { name: "Import" }));
    expect(heading()).toHaveTextContent("Import");
    expect(profileButton()).not.toHaveAttribute("data-active-page");
    await user.keyboard("{Control>},{/Control}");
    expect(heading()).toHaveTextContent("Settings");
  });

  it("closes with Escape and returns focus to the profile button", async () => {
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
