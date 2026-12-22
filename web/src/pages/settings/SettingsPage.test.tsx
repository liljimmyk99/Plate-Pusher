import { screen, waitFor, within } from "@testing-library/react";
import { PREFS_KEY } from "../../lib/prefs";
import { renderApp } from "../../test/renderApp";
import { groups } from "../../test/libraryFixtures";
import { testMe } from "../../test/fakeAuth";
import { libraryShare } from "@/test/shareFixtures";
import type { Schemas } from "../../api";

const sessions = [
  { id: "1", device_label: "Mac · Chrome", created_at: "2026-11-20T10:00:00.000Z", last_used_at: "2026-11-28T10:00:00.000Z", current: true },
  { id: "2", device_label: "iPhone · Safari", created_at: "2026-11-21T10:00:00.000Z", last_used_at: "2026-11-27T10:00:00.000Z", current: false },
];
const muscleGroups = groups.map((g) =>
  g.name === "Arms" ? { ...g, exercise_count: 3 } : g.name === "Legs" ? { ...g, exercise_count: 2, deprecated: true } : g,
);
const importSummary = { format: "xlsx", entries: 0, sets: 0, problem_rows: 0, exercises_created: 0, aliases_created: 0, routines_created: 0, skipped_rows: 0 } as const;
const imports = [
  { ...importSummary, id: "i1", file_name: "workouts-2025.xlsx", status: "imported", created_at: "2026-12-03T10:00:00.000Z", workouts: 48, sets: 300 },
  { ...importSummary, id: "i2", file_name: "notes-export.md", format: "markdown", status: "undone", created_at: "2026-11-30T10:00:00.000Z", workouts: 0 },
];

/**
 * Renders Settings over a fake API.
 * @param path - The path to open.
 * @param routes - Extra or replacement routes.
 * @param me - The signed-in user; left out for the default member.
 * @returns What `renderApp` returns.
 */
function render(path = "/settings", routes: Record<string, unknown> = {}, me?: Schemas["Me"]) {
  return renderApp({
    path,
    ...(me && { me }),
    routes: {
      "GET /v1/settings": { weekly_goal: 3 },
      "PATCH /v1/settings": (req: { body: unknown }) => req.body,
      "GET /v1/sessions": { items: sessions },
      "DELETE /v1/sessions/:id": [204, null],
      "POST /v1/sessions/revoke-others": [204, null],
      "GET /v1/exports/status": { workouts_csv: null, backup_json: null },
      "GET /v1/muscle-groups": { items: muscleGroups },
      "POST /v1/muscle-groups/:id/deprecate": muscleGroups[4],
      "POST /v1/muscle-groups/:id/restore": muscleGroups[0],
      "GET /v1/imports": { items: imports },
      "DELETE /v1/muscle-groups/:id": [204, null],
      ...routes,
    },
  });
}

/**
 * Reads the preferences saved in this browser.
 * @returns The preferences, or an empty object when none are saved.
 */
const prefs = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");

describe("Settings", () => {
  it("opens Account at /settings and switches sections from the menu", async () => {
    const { user } = render();
    const menu = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(menu).getByRole("link", { name: "Account" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Settings");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Profile", "Password & sign-in", "Signed-in devices"]);

    await user.click(within(menu).getByRole("link", { name: "Preferences" }));
    expect(within(menu).getByRole("link", { name: "Preferences" })).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "Preferences" })).toHaveFocus();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Weekly workout goal", "Accent colour", "Logging"]);
  });

  it("opens a deep-linked section", async () => {
    render("/settings/data");
    expect(await screen.findByRole("region", { name: "Export" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Data" })).toHaveAttribute("aria-current", "page");
  });

  it("shows the admin tabs to admins only", async () => {
    const backups = { enabled: true, folder: "/backups", host_folder: null, running: null, next_nightly_at: null, snapshots: [] };
    render("/settings/backups", { "GET /v1/admin/backups": backups }, { ...testMe, role: "admin" });
    expect(await screen.findByRole("link", { name: "Backups Nightly on" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/settings/admin");
    expect(await screen.findByRole("region", { name: "Backups" })).toBeInTheDocument();
  });

  it.each(["/settings/backups", "/settings/admin", "/settings/nope"])("shows a member Page not found at %s", async (path) => {
    render(path);
    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
  });

  it("saves the display name", async () => {
    const { user, api } = render("/settings/account", { "PATCH /v1/me": { ...testMe, display_name: "Sammy" } });
    const profile = await screen.findByRole("region", { name: "Profile" });
    const save = within(profile).getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();
    const name = within(profile).getByLabelText("Display name");
    await user.clear(name);
    await user.type(name, " Sammy ");
    await user.click(save);
    await waitFor(() => expect(api.called("PATCH", "/v1/me")[0]?.body).toEqual({ display_name: "Sammy" }));
  });

  it("deletes all data only once DELETE is typed", async () => {
    const { user, api } = render("/settings/data", { "DELETE /v1/me/data": { workouts: 1, routines: 2, exercises: 3 } });
    await user.click(await screen.findByRole("button", { name: "Delete all data" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete all data?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete everything" });
    await user.type(within(dialog).getByLabelText("Type DELETE to confirm"), "delete");
    expect(confirm).toBeDisabled();
    await user.clear(within(dialog).getByLabelText("Type DELETE to confirm"));
    await user.type(within(dialog).getByLabelText("Type DELETE to confirm"), "DELETE");
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.called("DELETE", "/v1/me/data")[0].body).toEqual({ confirm: "DELETE" });
  });

  it("shows the server's version and turns single-key shortcuts off", async () => {
    const { user } = render("/settings/server", { "GET /healthz": { status: "ok", version: "9.9.9", uptime_seconds: 1 } });
    expect(await screen.findByText("9.9.9")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Keyboard shortcuts" }));
    await user.click(screen.getByRole("switch", { name: "Keyboard shortcuts" }));
    expect(prefs().shortcuts).toBe(false);
    await user.keyboard("gr");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Settings");
    await user.click(screen.getByRole("switch", { name: "Keyboard shortcuts" }));
    await user.keyboard("gr");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Routines");
  });

  it("saves the weekly goal on the server", async () => {
    const { user, api } = render("/settings/preferences");
    const goal = await screen.findByRole("region", { name: "Weekly workout goal" });
    await user.click(await within(goal).findByRole("button", { name: "More workouts per week" }));
    expect(api.called("PATCH", "/v1/settings")[0].body).toEqual({ weekly_goal: 4 });
    expect(screen.getByText("Plate Pusher is always dark, so there is no theme setting.")).toBeInTheDocument();
  });

  it("clamps the weekly goal at 1 and 7", async () => {
    render("/settings/preferences", { "GET /v1/settings": { weekly_goal: 7 } });
    const goal = await screen.findByRole("region", { name: "Weekly workout goal" });
    expect(await within(goal).findByRole("button", { name: "More workouts per week" })).toBeDisabled();
    expect(within(goal).getByRole("button", { name: "Fewer workouts per week" })).toBeEnabled();
  });

  it("won't go below one workout a week", async () => {
    render("/settings/preferences", { "GET /v1/settings": { weekly_goal: 1 } });
    const goal = await screen.findByRole("region", { name: "Weekly workout goal" });
    expect(await within(goal).findByRole("button", { name: "Fewer workouts per week" })).toBeDisabled();
  });

  it("tags Accent colour and Logging as this device", async () => {
    render("/settings/preferences");
    expect(within(await screen.findByRole("region", { name: "Accent colour" })).getByText("This device")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Logging" })).getByText("This device")).toBeInTheDocument();
  });

  it("applies and remembers a preset accent on this device", async () => {
    const { user } = render("/settings/preferences");
    await user.click(await screen.findByRole("radio", { name: "Green" }));
    expect(screen.getByRole("radio", { name: "Green" })).toHaveAttribute("aria-checked", "true");
    expect(prefs().accent).toBe("green");
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#22C55E");
  });

  it("validates a custom hex and lightens a dark one", async () => {
    const { user } = render("/settings/preferences");
    const hex = await screen.findByRole("textbox", { name: "Hex" });
    await user.type(hex, "12345");
    expect(screen.getByText("Enter a 6-digit hex colour, like #ff7a1a.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use colour" })).toBeDisabled();
    await user.clear(hex);
    await user.type(hex, "1e1b4b");
    await user.click(screen.getByRole("button", { name: "Use colour" }));
    expect(prefs().accent).toBe("#1e1b4b");
    expect(screen.getByRole("radio", { name: "Custom" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Lightened for text and charts/)).toBeInTheDocument();
  });

  it("keeps the weight step and screen-awake on this device", async () => {
    const { user } = render("/settings/preferences");
    await user.click(await screen.findByRole("radio", { name: "2.5 lb" }));
    const awake = screen.getByRole("switch", { name: /Keep screen awake/ });
    expect(awake).toHaveAttribute("aria-checked", "true");
    await user.click(awake);
    expect(prefs()).toMatchObject({ weightStep: 250, keepAwake: false });
  });

  it("deprecates and deletes after confirming, restores, and offers Delete only for unused groups", async () => {
    const { user, api } = render("/settings/muscle-groups");
    const arms = await screen.findByRole("listitem", { name: "Arms" });
    expect(within(arms).getByText("3 exercises")).toBeInTheDocument();
    expect(within(screen.getByRole("listitem", { name: "Cardio" })).getByText("Not used")).toBeInTheDocument();
    expect(within(arms).queryByRole("button", { name: "Delete Arms" })).not.toBeInTheDocument();

    await user.click(within(arms).getByRole("button", { name: "Deprecate Arms" }));
    const deprecate = screen.getByRole("alertdialog", { name: "Deprecate Arms?" });
    expect(deprecate).toHaveTextContent("3 exercises use Arms.");
    await user.click(within(deprecate).getByRole("button", { name: "Deprecate" }));
    expect(api.called("POST", "/v1/muscle-groups/g5/deprecate")).toHaveLength(1);

    const legs = screen.getByRole("listitem", { name: "Legs" });
    expect(within(legs).getByText("Deprecated")).toBeInTheDocument();
    await user.click(within(legs).getByRole("button", { name: "Restore Legs" }));
    expect(api.called("POST", "/v1/muscle-groups/g1/restore")).toHaveLength(1);

    await user.click(within(screen.getByRole("listitem", { name: "Cardio" })).getByRole("button", { name: "Delete Cardio" }));
    const del = screen.getByRole("alertdialog", { name: "Delete Cardio?" });
    await user.click(within(del).getByRole("button", { name: "Keep it" }));
    expect(api.called("DELETE", "/v1/muscle-groups/g6")).toHaveLength(0);
    await user.click(within(screen.getByRole("listitem", { name: "Cardio" })).getByRole("button", { name: "Delete Cardio" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete group" }));
    expect(api.called("DELETE", "/v1/muscle-groups/g6")).toHaveLength(1);
  });

  it("adds a muscle group", async () => {
    const { user, api } = render("/settings/muscle-groups", { "POST /v1/muscle-groups": { ...muscleGroups[0], id: "g7", name: "Core" } });
    await user.type(await screen.findByRole("textbox", { name: "New muscle group" }), "Core");
    await user.click(screen.getByRole("button", { name: "Add group" }));
    expect(api.called("POST", "/v1/muscle-groups")[0].body).toEqual({ name: "Core" });
  });

  it("shows an error with Try again when the muscle groups don't load", async () => {
    render("/settings/muscle-groups", { "GET /v1/muscle-groups": [500, { code: "internal", message: "Something went wrong" }] });
    const section = await screen.findByRole("region", { name: "Muscle groups" });
    expect(await within(section).findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("lists recent imports and undoes one after confirming with the undo preview's counts", async () => {
    const { user, api } = render("/settings/data", {
      "GET /v1/imports/:id/undo-preview": { workouts: 48, sets: 300, exercises: [], variations: [], variants: [], supersets: [], aliases: [], routines: [] },
      "POST /v1/imports/:id/undo": { ...imports[0], status: "undone", workouts: 0 },
    });
    const section = await screen.findByRole("region", { name: "Import" });
    expect(within(section).getByRole("link", { name: "Open Import" })).toHaveAttribute("href", "/import");
    const row = await within(section).findByRole("row", { name: "workouts-2025.xlsx" });
    expect(row).toHaveTextContent("Dec 3");
    expect(row).toHaveTextContent("48");
    expect(row).toHaveTextContent("Imported");
    expect(within(section).getByRole("row", { name: "notes-export.md" })).toHaveTextContent("Undone");
    expect(within(section).getAllByRole("button", { name: /Undo import/ })).toHaveLength(1);

    await user.click(within(row).getByRole("button", { name: "Undo import workouts-2025.xlsx" }));
    const dialog = screen.getByRole("alertdialog", { name: "Undo import of workouts-2025.xlsx?" });
    expect(await within(dialog).findByText("This deletes 48 workouts (300 sets) it added.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Undo import" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/undo")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/undo")[0].body).toEqual({ keep_exercises: false });
  });

  it("says when there are no imports yet", async () => {
    render("/settings/data", { "GET /v1/imports": { items: [] } });
    const section = await screen.findByRole("region", { name: "Import" });
    expect(await within(section).findByText(/No imports yet/)).toBeInTheDocument();
  });

  it("signs a device out, and everywhere else, after confirming", async () => {
    const { user, api } = render("/settings/account");
    const mac = await screen.findByRole("row", { name: "Mac · Chrome" });
    expect(within(mac).getByText("This device")).toBeInTheDocument();
    expect(within(mac).queryByRole("button", { name: /Sign out/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign out iPhone · Safari" }));
    const one = screen.getByRole("alertdialog", { name: "Sign out iPhone · Safari?" });
    await user.click(within(one).getByRole("button", { name: "Cancel" }));
    expect(api.called("DELETE", "/v1/sessions/2")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Sign out iPhone · Safari" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Sign out device" }));
    expect(api.called("DELETE", "/v1/sessions/2")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    const all = screen.getByRole("alertdialog", { name: "Sign out everywhere else?" });
    expect(all).toHaveTextContent("1 other device (iPhone · Safari) is signed out now");
    await user.click(within(all).getByRole("button", { name: "Sign out 1 device" }));
    expect(api.called("POST", "/v1/sessions/revoke-others")).toHaveLength(1);
  });

  it("shows an error with Try again when the devices don't load", async () => {
    render("/settings/account", { "GET /v1/sessions": [500, { code: "internal", message: "Something went wrong" }] });
    const devices = await screen.findByRole("region", { name: "Signed-in devices" });
    expect(await within(devices).findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("downloads the workout log for a date range and shows when it was last exported", async () => {
    URL.createObjectURL = vi.fn(() => "blob:csv");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let last: string | null = null;
    const { user, api } = render("/settings/data", {
      "GET /v1/exports/status": () => ({ workouts_csv: last, backup_json: null }),
      "GET /v1/exports/workouts.csv": () => {
        last = "2026-11-28T10:00:00.000Z";
        return new Response(new Blob(["Date,Routine,Name,Amount,Weight,Notes\n"]), { status: 200, headers: { "Content-Type": "text/csv" } });
      },
    });
    const section = await screen.findByRole("region", { name: "Export" });
    await waitFor(() => expect(within(section).getByTestId("last-csv")).toHaveTextContent("Never exported"));
    await user.type(within(section).getByLabelText("From"), "2026-01-01");
    await user.type(within(section).getByLabelText("To"), "2026-03-31");
    await user.click(within(section).getByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const call = api.called("GET", "/v1/exports/workouts.csv")[0];
    expect(call.query.get("from")).toBe("2026-01-01");
    expect(call.query.get("to")).toBe("2026-03-31");
    await waitFor(() => expect(within(section).getByTestId("last-csv")).toHaveTextContent(/Last exported Nov 28/));
    click.mockRestore();
  });

  it("won't export when the range is backwards", async () => {
    const { user } = render("/settings/data");
    const section = await screen.findByRole("region", { name: "Export" });
    await user.type(within(section).getByLabelText("From"), "2026-05-01");
    await user.type(within(section).getByLabelText("To"), "2026-04-01");
    expect(within(section).getByRole("button", { name: "Download CSV" })).toBeDisabled();
    expect(within(section).getByText("The start date is after the end date.")).toBeInTheDocument();
  });

  it("downloads every exercise as a share file", async () => {
    URL.createObjectURL = vi.fn(() => "blob:share");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { user, api } = render("/settings/data", { "GET /v1/shares/library": libraryShare() });
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(within(section).getByRole("button", { name: "Download file" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.called("GET", "/v1/shares/library")[0].query.get("weights")).toBe("true");
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe("plate-pusher-library-all-exercises.json");
    click.mockRestore();
  });

  it("downloads the full JSON backup and shows when it was last made", async () => {
    URL.createObjectURL = vi.fn(() => "blob:json");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let last: string | null = null;
    const { user, api } = render("/settings/data", {
      "GET /v1/exports/status": () => ({ workouts_csv: null, backup_json: last }),
      "GET /v1/exports/backup.json": () => {
        last = "2026-11-29T09:30:00.000Z";
        return new Response(new Blob(["{}"]), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    });
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(within(section).getByRole("button", { name: "Download JSON" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.called("GET", "/v1/exports/backup.json")).toHaveLength(1);
    expect(await within(section).findByText(/Last exported Nov 29/)).toBeInTheDocument();
    // The CSV line is separate and still says never.
    expect(within(section).getByTestId("last-csv")).toHaveTextContent("Never exported");
    click.mockRestore();
  });
});

describe("Settings on a phone", () => {
  const desktop = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = (query: string) =>
      ({ matches: query === "(max-width: 767px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
  });
  afterEach(() => {
    window.matchMedia = desktop;
  });

  it("lists the sections in groups and opens each on its own screen with a back button", async () => {
    const { user } = render();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Settings");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["You", "Your lists", "Data & server"]);
    expect(await screen.findByRole("link", { name: /2 devices/ })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /^Preferences/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Preferences");
    expect(screen.getByRole("region", { name: "Weekly workout goal" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "All settings" }));
    await user.click(screen.getByRole("link", { name: /^Account/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    expect(await screen.findByRole("listitem", { name: "Mac · Chrome" })).toBeInTheDocument();
  });

  it("puts each muscle group's actions in a ⋯ menu", async () => {
    const { user, api } = render("/settings/muscle-groups");
    const cardio = await screen.findByRole("listitem", { name: "Cardio" });
    expect(within(cardio).queryByRole("button", { name: "Delete Cardio" })).not.toBeInTheDocument();
    await user.click(within(cardio).getByRole("button", { name: "More for Cardio" }));
    expect(screen.getByRole("menuitem", { name: "Move down" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(within(screen.getByRole("alertdialog", { name: "Delete Cardio?" })).getByRole("button", { name: "Delete group" }));
    expect(api.called("DELETE", "/v1/muscle-groups/g6")).toHaveLength(1);

    await user.click(within(screen.getByRole("listitem", { name: "Arms" })).getByRole("button", { name: "More for Arms" }));
    expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("shows the Admin group to admins", async () => {
    render("/settings", {}, { ...testMe, role: "admin" });
    expect(screen.getByRole("heading", { name: "Admin" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Backups/ })).toBeInTheDocument();
  });
});
