import { act, screen, waitFor, within } from "@testing-library/react";
import type { BackupList, BackupRun, Schemas } from "@/api";
import { renderApp } from "@/test/renderApp";
import { testMe } from "@/test/fakeAuth";

const admin: Schemas["Me"] = { ...testMe, role: "admin", onboarded: true };
const NOW = Date.parse("2026-12-14T19:15:00Z");

/**
 * Builds a finished backup.
 * @param ts - The UTC time in its file name.
 * @param kind - Whether it was started by hand or nightly.
 * @param extra - The fields to set.
 * @returns The backup.
 */
const snap = (ts: string, kind: "manual" | "nightly", extra: Partial<BackupRun> = {}): BackupRun => {
  const file = `plate-pusher-${ts}${kind === "manual" ? "-manual" : ""}.db`;
  return {
    id: file,
    kind,
    status: "succeeded",
    started_at: new Date(NOW - 60_000).toISOString(),
    finished_at: new Date(NOW).toISOString(),
    size_bytes: 12 * 1024 * 1024,
    file_name: file,
    location: `/backups/${file}`,
    host_path: `/srv/pp/backups/${file}`,
    copy_command: `scp macmini:/srv/pp/backups/${file} .`,
    phase: null,
    bytes_done: 0,
    bytes_total: null,
    duration_ms: 6000,
    error_message: null,
    ...extra,
  };
};

const nightly = snap("20261214T030000Z", "nightly");
const done = snap("20261214T191500Z", "manual");
const running: BackupRun = {
  ...done,
  status: "running",
  started_at: new Date(NOW - 3000).toISOString(),
  finished_at: null,
  size_bytes: null,
  duration_ms: null,
  phase: "snapshot",
  bytes_done: 5 * 1024 * 1024,
  bytes_total: 10 * 1024 * 1024,
};

/**
 * Builds the list of backups: turned on, with one nightly snapshot.
 * @param extra - The fields to set.
 * @returns The list.
 */
const list = (extra: Partial<BackupList> = {}): BackupList => ({
  enabled: true,
  folder: "/backups",
  host_folder: "/srv/pp/backups",
  running: null,
  next_nightly_at: "2026-12-15T03:00:00Z",
  snapshots: [nightly],
  ...extra,
});

/**
 * Creates a Server-Sent Events body the test writes to.
 * @returns `response`, `send` and `close`, to answer with the stream, write to it and end it.
 */
function sse() {
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
  return {
    /**
     * Answers a request with the stream.
     * @returns The response.
     */
    response: () => new Response(body, { headers: { "Content-Type": "text/event-stream" } }),
    /**
     * Sends one event.
     * @param event - The event's name.
     * @param run - The backup's state, sent as its data.
     * @returns What `act` returns.
     */
    send: (event: string, run: BackupRun) => act(() => ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(run)}\n\n`))),
    /**
     * Ends the stream.
     * @returns What `act` returns.
     */
    close: () => act(() => ctrl.close()),
  };
}

/**
 * Renders Settings → Backups as an admin over a fake API.
 * @param routes - The backup routes.
 * @returns What `renderApp` returns.
 */
function render(routes: Record<string, unknown>) {
  return renderApp({ path: "/settings/backups", me: admin, routes: { "GET /v1/muscle-groups": { items: [] }, ...routes } });
}

beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: NOW }));
afterEach(() => vi.useRealTimers());

describe("Settings · Backups", () => {
  it("resumes a running backup after a reload and follows it to the path and scp line", async () => {
    const stream = sse();
    let calls = 0;
    const { user } = render({
      "GET /v1/admin/backups": () => (++calls === 1 ? list({ running }) : list({ snapshots: [done, nightly] })),
      "GET /v1/admin/backups/:id/events": stream.response,
    });
    expect(await screen.findByText("Taking the snapshot…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Backing up…" })).toBeDisabled();

    stream.send("progress", running);
    expect(await screen.findByText(/^5\.0 MB of 10 MB · 0:03$/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Backup progress" })).toHaveAttribute("aria-valuenow", "50");

    stream.send("progress", { ...running, phase: "save" });
    expect(await screen.findByText("Saving to the folder…")).toBeInTheDocument();
    expect(screen.getByText("Save to folder").closest("li")).toHaveAttribute("aria-current", "step");

    stream.send("finished", done);
    stream.close();
    const saved = (await screen.findByText("Backup saved · 12 MB in 6s")).closest<HTMLElement>("[role=status]")!;
    expect(within(saved).getByText(done.host_path!)).toBeInTheDocument();
    expect(within(saved).getByText(done.copy_command!)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Back up now" })).toBeEnabled());

    await user.click(within(saved).getByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe(done.host_path);
    expect(await screen.findByText("Path copied")).toBeInTheDocument();
    await user.click(within(saved).getByRole("button", { name: "Copy command" }));
    expect(await navigator.clipboard.readText()).toBe(done.copy_command);
  });

  it("starts a backup and shows its progress at once", async () => {
    const stream = sse();
    let started = false;
    const { user, api } = render({
      "GET /v1/admin/backups": () => list({ running: started ? running : null }),
      "POST /v1/admin/backups": () => ((started = true), [202, running]),
      "GET /v1/admin/backups/:id/events": stream.response,
    });
    await user.click(await screen.findByRole("button", { name: "Back up now" }));
    expect(await screen.findByText("Taking the snapshot…")).toBeInTheDocument();
    expect(api.called("GET", `/v1/admin/backups/${running.id}/events`)).toHaveLength(1);
  });

  it("counts the elapsed time every second", async () => {
    const stream = sse();
    render({ "GET /v1/admin/backups": list({ running }), "GET /v1/admin/backups/:id/events": stream.response });
    expect(await screen.findByText(/· 0:03$/)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText(/· 0:05$/)).toBeInTheDocument();
  });

  it("shows a failure and leaves the snapshots alone", async () => {
    const stream = sse();
    render({ "GET /v1/admin/backups": list({ running }), "GET /v1/admin/backups/:id/events": stream.response });
    await screen.findByText("Taking the snapshot…");
    stream.send("finished", { ...running, status: "failed", error_message: "The backup folder is full or not writable." });
    expect(await screen.findByRole("alert")).toHaveTextContent("The backup didn’t finishThe backup folder is full or not writable. Older snapshots are untouched.");
    expect(screen.getByRole("button", { name: `Copy scp command for ${nightly.file_name}` })).toBeInTheDocument();
  });

  it("falls back to the list when the stream drops", async () => {
    const stream = sse();
    let calls = 0;
    render({
      "GET /v1/admin/backups": () => (++calls === 1 ? list({ running }) : list({ snapshots: [done, nightly] })),
      "GET /v1/admin/backups/:id/events": stream.response,
    });
    stream.send("progress", running);
    await screen.findByText(/5\.0 MB of 10 MB/);
    stream.close();
    expect(await screen.findByText("Backup saved · 12 MB in 6s")).toBeInTheDocument();
  });

  it("says when a backup is already running", async () => {
    const { user } = render({
      "GET /v1/admin/backups": list(),
      "POST /v1/admin/backups": [409, { error: { code: "backup_running", message: "A backup is already running." } }],
    });
    await user.click(await screen.findByRole("button", { name: "Back up now" }));
    expect(await screen.findByText("A backup is already running.")).toBeInTheDocument();
  });

  it("lists snapshots and the restore command, and marks an old newest as Behind", async () => {
    const old = { ...nightly, started_at: new Date(NOW - 3 * 86_400_000).toISOString() };
    const { user } = render({ "GET /v1/admin/backups": list({ snapshots: [old] }) });
    const card = await screen.findByRole("region", { name: "Backups" });
    expect(within(card).getByText("Behind")).toBeInTheDocument();
    expect(within(card).getByText(/newest snapshot is 3 days old/)).toBeInTheDocument();
    const table = within(screen.getByRole("region", { name: "Snapshots" })).getByRole("table");
    expect(within(table).getByText(old.file_name)).toBeInTheDocument();
    expect(within(table).getByText("Nightly")).toBeInTheDocument();
    await user.click(within(table).getByRole("button", { name: `Copy scp command for ${old.file_name}` }));
    expect(await navigator.clipboard.readText()).toBe(old.copy_command);
    expect(screen.getByText(`scripts/restore.sh ${old.file_name}`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read the backup and restore guide" })).toHaveAttribute("href", expect.stringContaining("docs/backups.md"));
  });

  it("explains Off and hides Back up now", async () => {
    render({
      "GET /v1/admin/backups": { enabled: false, folder: null, host_folder: null, running: null, next_nightly_at: null, snapshots: [] },
    });
    const card = await screen.findByRole("region", { name: "Backups" });
    expect(within(card).getByText("Off")).toBeInTheDocument();
    expect(card).toHaveTextContent(/Set BACKUP_DIR \(and BACKUP_HOST_DIR for its path on the Mac mini\), then restart the API\./);
    expect(screen.queryByRole("button", { name: "Back up now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Snapshots" })).not.toBeInTheDocument();
  });
});
