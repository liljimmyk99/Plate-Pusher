import { screen, waitFor, within } from "@testing-library/react";
import { PREFS_KEY } from "../../lib/prefs";
import { renderApp } from "../../test/renderApp";
import { groups } from "../../test/libraryFixtures";

const sessions = [
  { id: "1", device_label: "Mac · Chrome", created_at: "2026-11-20T10:00:00.000Z", last_used_at: "2026-11-28T10:00:00.000Z", current: true },
  { id: "2", device_label: "iPhone · Safari", created_at: "2026-11-21T10:00:00.000Z", last_used_at: "2026-11-27T10:00:00.000Z", current: false },
];
const muscleGroups = groups.map((g) => (g.name === "Arms" ? { ...g, exercise_count: 3 } : g));

function render(routes: Record<string, unknown> = {}) {
  return renderApp({
    path: "/settings",
    routes: {
      "GET /v1/settings": { weekly_goal: 3 },
      "PATCH /v1/settings": (req: { body: unknown }) => req.body,
      "GET /v1/sessions": { items: sessions },
      "DELETE /v1/sessions/:id": [204, null],
      "POST /v1/sessions/revoke-others": [204, null],
      "GET /v1/exports/status": { workouts_csv: null, backup_json: null },
      "GET /v1/muscle-groups": { items: muscleGroups },
      "POST /v1/muscle-groups/:id/deprecate": muscleGroups[4],
      "DELETE /v1/muscle-groups/:id": [204, null],
      ...routes,
    },
  });
}

const prefs = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");

describe("Settings", () => {
  it("has the sections in order", async () => {
    render();
    await screen.findByRole("region", { name: "Weekly workout goal" });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Weekly workout goal",
      "Accent colour",
      "Logging",
      "Muscle groups",
      "Change password",
      "Signed-in devices",
      "Export data",
      "Account",
    ]);
  });

  it("saves the weekly goal on the server", async () => {
    const { user, api } = render();
    const goal = await screen.findByRole("region", { name: "Weekly workout goal" });
    await user.click(await within(goal).findByRole("button", { name: "More workouts per week" }));
    expect(api.called("PATCH", "/v1/settings")[0].body).toEqual({ weekly_goal: 4 });
  });

  it("applies and remembers a preset accent on this device", async () => {
    const { user } = render();
    await user.click(await screen.findByRole("radio", { name: "Green" }));
    expect(screen.getByRole("radio", { name: "Green" })).toHaveAttribute("aria-checked", "true");
    expect(prefs().accent).toBe("green");
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#22C55E");
  });

  it("validates a custom hex and lightens a dark one", async () => {
    const { user } = render();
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
    const { user } = render();
    await user.click(await screen.findByRole("radio", { name: "2.5 lb" }));
    const awake = screen.getByRole("switch", { name: /Keep screen awake/ });
    expect(awake).toHaveAttribute("aria-checked", "true");
    await user.click(awake);
    expect(prefs()).toMatchObject({ weightStep: 250, keepAwake: false });
  });

  it("deprecates groups and deletes only unused ones", async () => {
    const { user, api } = render();
    const arms = await screen.findByRole("listitem", { name: "Arms" });
    expect(within(arms).getByText("3 exercises")).toBeInTheDocument();
    expect(within(arms).queryByRole("button", { name: "Delete Arms" })).not.toBeInTheDocument();
    await user.click(within(arms).getByRole("button", { name: "Deprecate Arms" }));
    expect(api.called("POST", "/v1/muscle-groups/g5/deprecate")).toHaveLength(1);
    await user.click(within(screen.getByRole("listitem", { name: "Cardio" })).getByRole("button", { name: "Delete Cardio" }));
    expect(api.called("DELETE", "/v1/muscle-groups/g6")).toHaveLength(1);
  });

  it("signs devices out", async () => {
    const { user, api } = render();
    const mac = await screen.findByRole("listitem", { name: "Mac · Chrome" });
    expect(within(mac).getByText("This device")).toBeInTheDocument();
    expect(within(mac).queryByRole("button", { name: /Sign out/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign out iPhone · Safari" }));
    expect(api.called("DELETE", "/v1/sessions/2")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    expect(api.called("POST", "/v1/sessions/revoke-others")).toHaveLength(1);
  });

  it("downloads the workout log for a date range and shows when it was last exported", async () => {
    URL.createObjectURL = vi.fn(() => "blob:csv");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let last: string | null = null;
    const { user, api } = render({
      "GET /v1/exports/status": () => ({ workouts_csv: last, backup_json: null }),
      "GET /v1/exports/workouts.csv": () => {
        last = "2026-11-28T10:00:00.000Z";
        return new Response(new Blob(["Date,Routine,Name,Amount,Weight,Notes\n"]), { status: 200, headers: { "Content-Type": "text/csv" } });
      },
    });
    const section = await screen.findByRole("region", { name: "Export data" });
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
    const { user } = render();
    const section = await screen.findByRole("region", { name: "Export data" });
    await user.type(within(section).getByLabelText("From"), "2026-05-01");
    await user.type(within(section).getByLabelText("To"), "2026-04-01");
    expect(within(section).getByRole("button", { name: "Download CSV" })).toBeDisabled();
    expect(within(section).getByText("The start date is after the end date.")).toBeInTheDocument();
  });

  it("downloads the full JSON backup and shows when it was last made", async () => {
    URL.createObjectURL = vi.fn(() => "blob:json");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let last: string | null = null;
    const { user, api } = render({
      "GET /v1/exports/status": () => ({ workouts_csv: null, backup_json: last }),
      "GET /v1/exports/backup.json": () => {
        last = "2026-11-29T09:30:00.000Z";
        return new Response(new Blob(["{}"]), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    });
    const section = await screen.findByRole("region", { name: "Export data" });
    await user.click(within(section).getByRole("button", { name: "Download backup" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.called("GET", "/v1/exports/backup.json")).toHaveLength(1);
    expect(await within(section).findByText(/Last exported Nov 29/)).toBeInTheDocument();
    // The CSV line is separate and still says never.
    expect(within(section).getByTestId("last-csv")).toHaveTextContent("Never exported");
    click.mockRestore();
  });
});
