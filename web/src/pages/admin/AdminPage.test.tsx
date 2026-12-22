import { screen, waitFor, within } from "@testing-library/react";
import type { AdminUser, Schemas } from "@/api";
import { renderApp } from "@/test/renderApp";
import { testMe } from "@/test/fakeAuth";

const admin: Schemas["Me"] = { ...testMe, role: "admin", onboarded: true };

const users: AdminUser[] = [
  { id: "1", username: "boss", display_name: "The Boss", role: "admin", must_change_password: false, created_at: "2026-11-01T00:00:00.000Z", last_active: "2026-11-28T10:00:00.000Z" },
  { id: "2", username: "newbie", display_name: null, role: "member", must_change_password: true, created_at: "2026-11-20T00:00:00.000Z", last_active: null },
];

/**
 * Renders the admin panel over a fake API.
 * @param routes - Extra or replacement routes.
 * @param me - The signed-in user.
 * @returns What `renderApp` returns.
 */
function render(routes: Record<string, unknown> = {}, me = admin) {
  return renderApp({ path: "/admin", me, routes: { "GET /v1/admin/users": { items: users }, ...routes } });
}

describe("Admin · Users", () => {
  it("lists the accounts with their role and whether they must change password", async () => {
    render();
    const boss = await screen.findByRole("listitem", { name: "boss" });
    expect(within(boss).getByText("Admin")).toBeInTheDocument();
    expect(within(boss).getByText(/last active Nov 28/)).toBeInTheDocument();
    const newbie = screen.getByRole("listitem", { name: "newbie" });
    expect(within(newbie).getByText("Member")).toBeInTheDocument();
    expect(within(newbie).getByText("Must change password")).toBeInTheDocument();
    expect(within(newbie).getByText(/never signed in/)).toBeInTheDocument();
  });

  it("adds a user who must choose their own password", async () => {
    const created: AdminUser = { ...users[1], id: "3", username: "casey", role: "member", display_name: "Casey" };
    const { user, api } = render({ "POST /v1/admin/users": [201, created] });
    await user.click(await screen.findByRole("button", { name: "Add user" }));
    const dialog = await screen.findByRole("dialog", { name: "Add user" });
    const submit = within(dialog).getByRole("button", { name: "Add user" });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Username"), "casey");
    await user.type(within(dialog).getByLabelText("Display name (optional)"), "Casey");
    await user.type(within(dialog).getByLabelText("Initial password"), "short");
    expect(submit).toBeDisabled();
    await user.clear(within(dialog).getByLabelText("Initial password"));
    await user.type(within(dialog).getByLabelText("Initial password"), "a long enough pass");
    expect(within(dialog).getByRole("switch", { name: /choose their own password/ })).toBeChecked();
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(() => expect(api.called("POST", "/v1/admin/users")).toHaveLength(1));
    expect(api.called("POST", "/v1/admin/users")[0].body).toEqual({
      username: "casey",
      display_name: "Casey",
      role: "member",
      password: "a long enough pass",
      must_change_password: true,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("fills a generated password that meets the rules, and can add an admin without the forced change", async () => {
    const { user, api } = render({ "POST /v1/admin/users": [201, { ...users[0], id: "9", username: "second" }] });
    await user.click(await screen.findByRole("button", { name: "Add user" }));
    const dialog = await screen.findByRole("dialog", { name: "Add user" });
    await user.type(within(dialog).getByLabelText("Username"), "second");
    await user.click(within(dialog).getByRole("radio", { name: "Admin" }));
    await user.click(within(dialog).getByRole("switch", { name: /choose their own password/ }));
    await user.click(within(dialog).getByRole("button", { name: "Generate" }));
    expect((within(dialog).getByLabelText("Initial password") as HTMLInputElement).value.length).toBeGreaterThanOrEqual(12);
    await user.click(within(dialog).getByRole("button", { name: "Add user" }));
    await waitFor(() => expect(api.called("POST", "/v1/admin/users")).toHaveLength(1));
    expect(api.called("POST", "/v1/admin/users")[0].body).toMatchObject({ username: "second", role: "admin", must_change_password: false });
  });

  it("says when the username is taken", async () => {
    const { user } = render({ "POST /v1/admin/users": [409, { error: { code: "username_taken", message: "That username is already taken." } }] });
    await user.click(await screen.findByRole("button", { name: "Add user" }));
    const dialog = await screen.findByRole("dialog", { name: "Add user" });
    await user.type(within(dialog).getByLabelText("Username"), "boss");
    await user.type(within(dialog).getByLabelText("Initial password"), "a long enough pass");
    await user.click(within(dialog).getByRole("button", { name: "Add user" }));
    expect(await within(dialog).findByText("That username is already taken.")).toBeInTheDocument();
  });

  it("resets a password", async () => {
    const { user, api } = render({ "POST /v1/admin/users/:id/password": [204, null] });
    await user.click(await screen.findByRole("button", { name: "Reset password for newbie" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset password for newbie" });
    const submit = within(dialog).getByRole("button", { name: "Reset password" });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByLabelText("New password"), "brand new password");
    await user.click(submit);
    await waitFor(() => expect(api.called("POST", "/v1/admin/users/2/password")).toHaveLength(1));
    expect(api.called("POST", "/v1/admin/users/2/password")[0].body).toEqual({ password: "brand new password", must_change_password: true });
  });

  it("shows members a not-found page and never asks the API", async () => {
    const { api } = renderApp({ path: "/admin", routes: { "GET /v1/admin/users": { items: users } } });
    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(api.called("GET", "/v1/admin/users")).toHaveLength(0);
  });

  it("explains a failed load", async () => {
    render({ "GET /v1/admin/users": [403, { error: { code: "admin_required", message: "Admins only." } }] });
    expect(await screen.findByText("Only admins can do that.")).toBeInTheDocument();
  });
});

describe("Admin · Status", () => {
  const status = {
    version: "0.4.0+abc123",
    started_at: "2026-11-28T12:00:00.000Z",
    uptime_seconds: 3 * 3600 + 5 * 60,
    database_size_bytes: 5 * 1024 * 1024,
    backups_enabled: true,
    last_backup: null,
  };

  it("shows the server's values, and 'None yet' for the backup", async () => {
    const { user } = render({ "GET /v1/admin/status": status });
    await user.click(await screen.findByRole("tab", { name: "Status" }));
    const dl = await screen.findByLabelText("Server status");
    expect(within(dl).getByText("0.4.0+abc123")).toBeInTheDocument();
    expect(within(dl).getByText(/3h 5m \(since Nov 28\)/)).toBeInTheDocument();
    expect(within(dl).getByText("5.0 MB")).toBeInTheDocument();
    expect(within(dl).getByText("None yet")).toBeInTheDocument();
  });

  it("shows the last backup when there is one, and refreshes on demand", async () => {
    let calls = 0;
    const { user } = render({
      "GET /v1/admin/status": () => {
        calls++;
        return { ...status, uptime_seconds: calls * 60, last_backup: { at: "2026-11-30T12:00:00.000Z", size_bytes: 2048 } };
      },
    });
    await user.click(await screen.findByRole("tab", { name: "Status" }));
    const dl = await screen.findByLabelText("Server status");
    expect(within(dl).getByText("Nov 30 · 2.0 KB")).toBeInTheDocument();
    expect(within(dl).getByText(/^1m/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(within(screen.getByLabelText("Server status")).getByText(/^2m/)).toBeInTheDocument());
  });

  it("says when backups are off", async () => {
    const { user } = render({ "GET /v1/admin/status": { ...status, backups_enabled: false } });
    await user.click(await screen.findByRole("tab", { name: "Status" }));
    const dl = await screen.findByLabelText("Server status");
    expect(within(dl).getByText("Off (no backup folder set)")).toBeInTheDocument();
  });
});
