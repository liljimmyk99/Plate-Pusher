import { screen, waitFor, within } from "@testing-library/react";
import type { ImportReview, ImportRow, ImportSummary } from "@/api";
import { describeMember } from "@/lib/importText";
import { exercise, groups } from "@/test/libraryFixtures";
import { renderApp } from "@/test/renderApp";

const summary = (over: Partial<ImportSummary> = {}): ImportSummary => ({
  id: "i1",
  file_name: "log.md",
  format: "markdown",
  status: "review",
  created_at: "2026-11-28T10:00:00.000Z",
  workouts: 0,
  entries: 0,
  sets: 0,
  problem_rows: 0,
  exercises_created: 0,
  aliases_created: 0,
  routines_created: 0,
  skipped_rows: 0,
  ...over,
});

const bench = exercise({ name: "Bench Press" });
const benchRef = { id: bench.id, name: bench.name, archived: false, tracking: "weight_reps", load: "weighted", variations: bench.variations.map((v) => ({ id: v.id, name: v.name, archived: false })) } as const;

const seg = (weight: number, reps: number) => ({ weight, reps, seconds: null, to_failure: false });
const member = (name: string, over: Record<string, unknown> = {}) => ({
  name, notes: [], tracking: "weight_reps", style: "straight", bodyweight: false, assisted: false, blank_weight: false,
  sets: [0, 1, 2].map(() => ({ segments: [seg(13500, 10)] })), ...over,
});
const row = (line: number, raw: string, name: string, over: Partial<ImportRow> = {}): ImportRow =>
  ({
    line, raw, status: "ok", problem: null, date: "2025-03-14", routine: "Pull", notes: [], members: [member(name)], edited: false,
    cells: { date: "2025-03-14", routine: "Pull", name, amount: "3x10", weight: "135", notes: "" }, ...over,
  }) as ImportRow;

function review(over: Partial<ImportReview> = {}): ImportReview {
  return {
    import: summary(),
    needs_date: false,
    history: { can_undo: false, can_redo: false },
    rows: [
      row(3, "| 2025-03-14 | Bench-Press | 3x10 | 135 |", "Bench-Press"),
      row(4, "| 2025-03-14 | Cable Fly | 3x12 | 30 |", "Cable Fly"),
      {
        ...row(5, "| 2025-03-14 | Row | lots | 5 |", "Row"), status: "problem", problem: "The amount \"lots\" isn't SxR", members: [],
        cells: { date: "2025-03-14", routine: "Pull", name: "Row", amount: "lots", weight: "5", notes: "" },
      } as ImportRow,
    ],
    names: [
      { name: "Bench-Press", kind: "similar", rows: 1, exercise: null, similar: [benchRef], tracking: "weight_reps", load: "weighted", warnings: [] },
      { name: "Cable Fly", kind: "new", rows: 1, exercise: null, similar: [], tracking: "weight_reps", load: "weighted", warnings: [] },
    ],
    ...over,
  } as ImportReview;
}

const baseRoutes = {
  "GET /v1/imports": { items: [] },
  "GET /v1/muscle-groups": { items: groups },
  "GET /v1/exercises": { items: [bench] },
  "GET /v1/routine-groups": { items: [{ id: "rg1", name: "Push", sort_order: 1, routine_count: 0 }] },
  "GET /v1/routines": { items: [{ id: "r1", name: "Pull A", group_id: null, sort_order: 1, notes: null, item_count: 3, created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z", last_done: null, suggested: false }] },
};

describe("Import: upload", () => {
  it("uploads a file and goes to its review", async () => {
    const { user, api } = renderApp({
      path: "/import",
      routes: { ...baseRoutes, "POST /v1/imports": [201, review()], "GET /v1/imports/:id": review() },
    });
    const input = await screen.findByLabelText("Choose a file to import");
    await user.upload(input, new File(["| Name | Amount | Weight |"], "log.md", { type: "text/markdown" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Review import" })).toBeInTheDocument();
    expect(api.called("POST", "/v1/imports")).toHaveLength(1);
  });

  it("reviews pasted text", async () => {
    const { user, api } = renderApp({
      path: "/import",
      routes: { ...baseRoutes, "POST /v1/imports": [201, review()], "GET /v1/imports/:id": review() },
    });
    const box = await screen.findByLabelText("Workout text");
    const button = screen.getByRole("button", { name: "Review pasted text" });
    expect(button).toBeDisabled();
    await user.click(box);
    await user.paste("Push 3/12\nName\tAmount\tWeight\nCable Fly\t15x12x10\t30");
    await user.click(button);
    expect(await screen.findByRole("heading", { level: 1, name: "Review import" })).toBeInTheDocument();
    const sent = api.called("POST", "/v1/imports")[0].body as { multipart: string };
    expect(sent.multipart).toContain('name="text"');
    expect(sent.multipart).toContain("Cable Fly\t15x12x10\t30");
    expect(sent.multipart).not.toContain('name="file"');
  });

  it("shows why pasted text was refused", async () => {
    const { user } = renderApp({
      path: "/import",
      routes: { ...baseRoutes, "POST /v1/imports": [400, { error: { code: "invalid_import_file", message: "The text needs a header line with Name, Amount and Weight." } }] },
    });
    await user.type(await screen.findByLabelText("Workout text"), "just notes");
    await user.click(screen.getByRole("button", { name: "Review pasted text" }));
    expect(await screen.findByText("The text needs a header line with Name, Amount and Weight.")).toBeInTheDocument();
  });

  it("shows why a file was refused", async () => {
    const { user } = renderApp({
      path: "/import",
      routes: { ...baseRoutes, "POST /v1/imports": [400, { error: { code: "invalid_import_file", message: "The file needs Name, Amount and Weight columns." } }] },
    });
    await user.upload(await screen.findByLabelText("Choose a file to import"), new File(["x"], "bad.csv"));
    expect(await screen.findByText("The file needs Name, Amount and Weight columns.")).toBeInTheDocument();
  });

  it("downloads the template", async () => {
    const created = vi.fn(() => "blob:template");
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { user, api } = renderApp({
      path: "/import",
      routes: { ...baseRoutes, "GET /v1/imports/template": new Response(new Blob(["xlsx"]), { status: 200, headers: { "Content-Type": "application/octet-stream" } }) },
    });
    await user.click(await screen.findByRole("button", { name: "Download template" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.called("GET", "/v1/imports/template")).toHaveLength(1);
    click.mockRestore();
  });

  const preview = (over: Record<string, unknown> = {}) => ({
    workouts: 2, entries: 6, sets: 18, routines: [], exercises: ["Cable Fly", "Lat Row"], variations: [], variants: ["Cable Fly · Standard · 3x12"],
    supersets: ["Bicep Curl + Tricep Pushdown"], aliases: ["Bench-Press"], ...over,
  });

  function pastImports() {
    let imports = [summary({ id: "i9", file_name: "old.csv", status: "imported", workouts: 2, sets: 18, exercises_created: 1 })];
    return renderApp({
      path: "/import",
      routes: {
        ...baseRoutes,
        "GET /v1/imports": () => ({ items: imports }),
        "GET /v1/imports/:id/undo-preview": preview(),
        "POST /v1/imports/:id/undo": () => {
          imports = [{ ...imports[0], status: "undone", workouts: 0, sets: 0 }];
          return imports[0];
        },
      },
    });
  }

  it("lists past imports", async () => {
    pastImports();
    const item = await screen.findByRole("listitem", { name: "old.csv" });
    expect(within(item).getByText(/2 workouts · 18 sets · 1 new exercise/)).toBeInTheDocument();
  });

  it("names everything an undo would delete, and removes it when asked", async () => {
    const { user, api } = pastImports();
    await user.click(within(await screen.findByRole("listitem", { name: "old.csv" })).getByRole("button", { name: "Undo import old.csv" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByText(/deletes 2 workouts \(18 sets\)/)).toBeInTheDocument();
    expect(within(within(dialog).getByRole("region", { name: "Exercises" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Cable Fly", "Lat Row"]);
    expect(within(dialog).getByRole("region", { name: "Variants" })).toHaveTextContent("Cable Fly · Standard · 3x12");
    expect(within(dialog).getByRole("region", { name: "Supersets" })).toHaveTextContent("Bicep Curl + Tricep Pushdown");
    expect(within(dialog).getByRole("region", { name: /Saved names/ })).toHaveTextContent("Bench-Press");
    expect(within(dialog).queryByRole("region", { name: "Variations" })).not.toBeInTheDocument(); // empty lists are left out
    expect(api.called("POST", "/v1/imports/i9/undo")).toHaveLength(0); // nothing happens until a button is pressed
    await user.click(within(dialog).getByRole("button", { name: "Undo and remove exercises" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i9/undo")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i9/undo")[0].body).toEqual({ keep_exercises: false });
    expect(await within(await screen.findByRole("listitem", { name: "old.csv" })).findByText("Undone")).toBeInTheDocument();
  });

  it("can undo and keep the exercises", async () => {
    const { user, api } = pastImports();
    await user.click(within(await screen.findByRole("listitem", { name: "old.csv" })).getByRole("button", { name: "Undo import old.csv" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(await within(dialog).findByRole("button", { name: "Undo, keep exercises" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i9/undo")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i9/undo")[0].body).toEqual({ keep_exercises: true });
  });

  it("offers one plain Undo when there are no exercises to remove, and Cancel does nothing", async () => {
    const { user, api } = renderApp({
      path: "/import",
      routes: {
        ...baseRoutes,
        "GET /v1/imports": { items: [summary({ id: "i9", file_name: "old.csv", status: "imported", workouts: 1, sets: 3 })] },
        "GET /v1/imports/:id/undo-preview": preview({ routines: [], exercises: [], variants: [], supersets: [], aliases: [], workouts: 1, sets: 3 }),
        "POST /v1/imports/:id/undo": summary({ status: "undone" }),
      },
    });
    await user.click(await screen.findByRole("button", { name: "Undo import old.csv" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByText(/deletes 1 workout \(3 sets\)/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Undo, keep exercises" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.called("POST", "/v1/imports/i9/undo")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Undo import old.csv" }));
    await user.click(await within(await screen.findByRole("alertdialog")).findByRole("button", { name: "Undo import" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i9/undo")).toHaveLength(1));
  });

  it("shows why the preview failed and doesn't let the undo run blind", async () => {
    const { user } = renderApp({
      path: "/import",
      routes: {
        ...baseRoutes,
        "GET /v1/imports": { items: [summary({ id: "i9", file_name: "old.csv", status: "imported", workouts: 1 })] },
        "GET /v1/imports/:id/undo-preview": [409, { error: { code: "import_not_undoable", message: "Only an imported file can be undone." } }],
      },
    });
    await user.click(await screen.findByRole("button", { name: "Undo import old.csv" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByText("Only an imported file can be undone.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Undo import" })).toBeDisabled();
  });

  it("shows an empty state", async () => {
    renderApp({ path: "/import", routes: baseRoutes });
    expect(await screen.findByText(/No imports yet/)).toBeInTheDocument();
  });
});

describe("Import: review", () => {
  function setup(r = review(), extra: Record<string, unknown> = {}) {
    let current = r;
    return renderApp({
      path: "/import/i1",
      routes: {
        ...baseRoutes,
        "GET /v1/imports/:id": () => current,
        "POST /v1/imports/:id/commit": () => {
          const done = summary({ status: "imported", workouts: 1, entries: 2, sets: 6 });
          current = { ...current, import: done, names: [] };
          return done;
        },
        ...extra,
      },
    });
  }

  it("shows each parsed row beside its raw line, and the summary", async () => {
    setup();
    const table = await screen.findByRole("table", { name: "Parsed rows" });
    expect(within(table).getByText("| 2025-03-14 | Bench-Press | 3x10 | 135 |")).toBeInTheDocument();
    expect(within(table).getAllByText(/3 × 10 @ 135/)).toHaveLength(2);
    const sum = screen.getByRole("list", { name: "Import summary" });
    expect(within(sum).getByText("1 workout")).toBeInTheDocument();
    expect(within(sum).getByText("6 sets")).toBeInTheDocument();
    expect(within(sum).getByText("1 similar name")).toBeInTheDocument();
    expect(within(sum).getByText("1 new exercise")).toBeInTheDocument();
    expect(within(sum).getByText("1 problem row")).toBeInTheDocument();
    // The problem row keeps its raw line and the reason.
    expect(screen.getByText("| 2025-03-14 | Row | lots | 5 |")).toBeInTheDocument();
    expect(screen.getByText(/isn't SxR/)).toBeInTheDocument();
  });

  it("keeps Import disabled until every similar name is answered", async () => {
    const { user, api } = setup();
    const button = await screen.findByRole("button", { name: "Import 1 workout" });
    expect(button).toBeDisabled();
    expect(screen.getByText(/1 similar name still to decide/)).toBeInTheDocument();

    // Answering the similar name isn't enough while the new exercise has no muscle group.
    await user.click(screen.getByRole("button", { name: "Same exercise" }));
    expect(button).toBeDisabled();
    expect(screen.getByText(/1 new exercise still to set up/)).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Muscle group for Cable Fly" }));
    await user.click(await screen.findByRole("option", { name: "Chest" }));
    await waitFor(() => expect(button).toBeEnabled());

    await user.click(button);
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [
        { name: "Bench-Press", action: "same", exercise_id: bench.id },
        { name: "Cable Fly", action: "new", muscle_group_id: "g2" },
      ],
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Import done" })).toBeInTheDocument();
  });

  it("'Different' needs a muscle group before it counts as complete", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Different" }));
    expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "Muscle group for Bench-Press" }));
    await user.click(await screen.findByRole("option", { name: "Chest" }));
    await user.click(screen.getByRole("combobox", { name: "Match Cable Fly to an existing exercise" }));
    await user.click(await screen.findByRole("option", { name: "Bench Press" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeEnabled());
  });

  it("asks for the workout's date when the file has none", async () => {
    const r = review({
      needs_date: true,
      names: [review().names[1]],
      rows: [row(3, "| Cable Fly | 3x12 | 30 |", "Cable Fly", { date: null, routine: null })],
    });
    const { user, api } = setup(r);
    expect(await screen.findByRole("heading", { level: 2, name: "When was this workout?" })).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Muscle group for Cable Fly" }));
    await user.click(await screen.findByRole("option", { name: "Chest" }));
    const date = screen.getByLabelText("Date");
    await user.clear(date);
    await user.type(date, "2026-03-02");
    await user.type(screen.getByLabelText("Routine (optional)"), "Pull");
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toMatchObject({ date: "2026-03-02", routine: "Pull" });
  });

  it("prefills the date and routine from a pasted title", async () => {
    const r = review({
      needs_date: true,
      date_hint: "03-12",
      routine_hint: "Push Hybrid",
      import: summary({ file_name: "Pasted text" }),
      names: [],
      rows: [row(3, "Cable Fly | 3x12 | 30", "Cable Fly", { date: null, routine: null })],
    });
    setup(r);
    expect(await screen.findByLabelText("Date")).toHaveValue(`${new Date().getFullYear()}-03-12`);
    expect(screen.getByLabelText("Routine (optional)")).toHaveValue("Push Hybrid");
    expect(screen.getByText("The title's date has no year, so check it. All of it is logged as one workout.")).toBeInTheDocument();
  });

  it("shows a warning for a matched exercise that can't hold the rows, and lets a variation be picked", async () => {
    const inc = { id: "inc", name: "Incline", archived: false };
    const r = review({
      names: [
        {
          name: "Bench Press", kind: "exact", rows: 1, tracking: "duration", load: "weighted", similar: [], warnings: ["tracking_mismatch"],
          exercise: { ...benchRef, variations: [...benchRef.variations, inc] },
        },
      ],
      rows: [row(3, "| Bench Press | 3x60s |", "Bench Press")],
    });
    const { user, api } = setup(r);
    const item = await screen.findByRole("listitem", { name: "Bench Press" });
    expect(within(item).getByText(/timed but the exercise isn't/)).toBeInTheDocument();
    await user.click(within(item).getByRole("combobox", { name: "Variation for Bench Press" }));
    await user.click(await screen.findByRole("option", { name: "Incline" }));
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({ resolutions: [{ name: "Bench Press", action: "same", variation_id: "inc" }] });
  });

  it("maps a new name to an existing exercise and creates a variation for it inline", async () => {
    const r = review({ names: [review().names[1]], rows: [row(4, "| 2025-03-14 | Cable Fly | 3x12 | 30 |", "Cable Fly")] });
    const { user, api } = setup(r);
    await user.click(await screen.findByRole("combobox", { name: "Match Cable Fly to an existing exercise" }));
    await user.click(await screen.findByRole("option", { name: "Bench Press" }));
    // Shown even when the exercise has only one variation.
    const variation = screen.getByRole("combobox", { name: "Variation for Cable Fly" });
    expect(variation).toHaveTextContent("Standard");
    await user.click(variation);
    await user.click(await screen.findByRole("option", { name: "New variation…" }));
    expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeDisabled();
    expect(screen.getByText("Name the new variation for Cable Fly.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("New variation name for Cable Fly"), "  Neutral grip ");
    await waitFor(() => expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [{ name: "Cable Fly", action: "same", exercise_id: bench.id, variation_name: "Neutral grip" }],
    });
  });

  it("goes back to an existing variation after choosing New variation…", async () => {
    const r = review({ names: [review().names[1]], rows: [row(4, "| 2025-03-14 | Cable Fly | 3x12 | 30 |", "Cable Fly")] });
    const { user, api } = setup(r);
    await user.click(await screen.findByRole("combobox", { name: "Match Cable Fly to an existing exercise" }));
    await user.click(await screen.findByRole("option", { name: "Bench Press" }));
    await user.click(screen.getByRole("combobox", { name: "Variation for Cable Fly" }));
    await user.click(await screen.findByRole("option", { name: "New variation…" }));
    await user.type(screen.getByLabelText("New variation name for Cable Fly"), "Wide");
    await user.click(screen.getByRole("combobox", { name: "Variation for Cable Fly" }));
    await user.click(await screen.findByRole("option", { name: "Standard" }));
    expect(screen.queryByLabelText("New variation name for Cable Fly")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [{ name: "Cable Fly", action: "same", exercise_id: bench.id, variation_id: bench.variations[0].id }],
    });
  });

  it("names a new variation for a matched exercise and for a similar name", async () => {
    const r = review({
      names: [
        review().names[0],
        { name: "Bench Press", kind: "exact", rows: 1, tracking: "weight_reps", load: "weighted", similar: [], warnings: [], exercise: benchRef },
      ],
      rows: [row(3, "| Bench-Press | 3x10 | 135 |", "Bench-Press"), row(4, "| Bench Press | 3x10 | 135 |", "Bench Press")],
    });
    const { user, api } = setup(r);
    await user.click(await screen.findByRole("button", { name: "Same exercise" }));
    await user.click(screen.getByRole("combobox", { name: "Variation for Bench-Press" }));
    await user.click(await screen.findByRole("option", { name: "New variation…" }));
    await user.type(screen.getByLabelText("New variation name for Bench-Press"), "Paused");
    await user.click(screen.getByRole("combobox", { name: "Variation for Bench Press" }));
    await user.click(await screen.findByRole("option", { name: "New variation…" }));
    await user.type(screen.getByLabelText("New variation name for Bench Press"), "Close grip");
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [
        { name: "Bench-Press", action: "same", exercise_id: bench.id, variation_name: "Paused" },
        { name: "Bench Press", action: "same", variation_name: "Close grip" },
      ],
    });
  });

  it("saves the workout as a routine with the name and group the user chooses", async () => {
    const r = review({ names: [review().names[1]], rows: [row(3, "| 2025-03-14 | Pull | Cable Fly | 3x12 | 30 |", "Cable Fly")] });
    const { user, api } = setup(r);
    const section = await screen.findByRole("region", { name: "Save as a routine too" });
    expect(within(section).getByText(/only logged as workouts/)).toBeInTheDocument();
    await user.click(within(section).getByRole("switch", { name: "Save as a routine too" }));
    // Prefilled from the file's routine name, and required.
    const name = within(section).getByLabelText("Routine name");
    expect(name).toHaveValue("Pull");
    await user.clear(name);
    await user.click(await screen.findByRole("button", { name: /^Import \d+ workouts?$/ }));
    expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeDisabled();
    expect(screen.getByText(/Name the routine/)).toBeInTheDocument();
    await user.type(name, "  My Pull  ");
    await user.click(within(section).getByRole("combobox", { name: "Group" }));
    await user.click(await screen.findByRole("option", { name: "Push" }));
    expect(within(section).getByText(/Undoing this import also removes the routine/)).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Muscle group for Cable Fly" }));
    await user.click(await screen.findByRole("option", { name: "Chest" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [{ name: "Cable Fly", action: "new", muscle_group_id: "g2" }],
      save_routine: { name: "My Pull", group_id: "rg1" },
    });
  });

  it("says when a routine of that name exists, and picks which workout to build from", async () => {
    const r = review({
      names: [],
      rows: [
        row(3, "| 2025-03-14 | Pull | Cable Fly | 3x12 | 30 |", "Cable Fly"),
        row(4, "| 2025-03-21 | Legs | Squat | 3x5 | 225 |", "Squat", { date: "2025-03-21", routine: "Legs" }),
      ],
    });
    const { user, api } = setup(r);
    const section = await screen.findByRole("region", { name: "Save as a routine too" });
    await user.click(within(section).getByRole("switch", { name: "Save as a routine too" }));
    await user.click(within(section).getByRole("combobox", { name: "Build the routine from" }));
    expect(await screen.findByRole("option", { name: "2025-03-14 · Pull" })).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "2025-03-21 · Legs" }));
    const name = within(section).getByLabelText("Routine name");
    await user.clear(name);
    await user.type(name, "pull a");
    expect(await within(section).findByText(/You already have a routine called pull a\. Nothing will be created or changed/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import 2 workouts" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [],
      save_routine: { name: "pull a", from_date: "2025-03-21", from_routine: "Legs" },
    });
  });

  it("follows the routine typed for a file without dates, and sends nothing when off", async () => {
    const r = review({ needs_date: true, names: [], rows: [row(3, "| Cable Fly | 3x12 | 30 |", "Cable Fly", { date: null, routine: null })] });
    const { user, api } = setup(r);
    await user.type(await screen.findByLabelText("Routine (optional)"), "Pull day");
    await user.click(screen.getByRole("switch", { name: "Save as a routine too" }));
    expect(screen.getByLabelText("Routine name")).toHaveValue("Pull day");
    await user.click(screen.getByRole("switch", { name: "Save as a routine too" }));
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).not.toHaveProperty("save_routine");
  });

  it("lists the routine an undo removes", async () => {
    const { user } = renderApp({
      path: "/import",
      routes: {
        ...baseRoutes,
        "GET /v1/imports": { items: [summary({ id: "i9", file_name: "old.csv", status: "imported", workouts: 1, routines_created: 1 })] },
        "GET /v1/imports/:id/undo-preview": { workouts: 1, entries: 3, sets: 9, routines: ["My Pull"], exercises: [], variations: [], variants: [], supersets: [], aliases: [] },
      },
    });
    expect(await screen.findByText(/1 routine saved/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo import old.csv" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByRole("region", { name: "Routine" })).toHaveTextContent("My Pull");
    expect(within(dialog).queryByRole("button", { name: "Undo, keep exercises" })).not.toBeInTheDocument();
  });

  /** Answers PUT …/rows/:line with the row read again: ok unless the weight says "heavy". */
  function editRoutes() {
    return {
      "PUT /v1/imports/:id/rows/:line": (req: { params: Record<string, string>; body: unknown }) => {
        const cells = req.body as ImportRow["cells"];
        const line = Number(req.params.line);
        const r = review();
        const bad = cells.weight === "heavy";
        const fixed = {
          ...row(line, r.rows.find((x) => x.line === line)!.raw, cells.name),
          cells: { ...{ date: "", routine: "", notes: "" }, ...cells } as ImportRow["cells"],
          edited: true,
          ...(bad ? { status: "problem", problem: 'The weight "heavy" isn\'t a number', members: [] } : {}),
        } as ImportRow;
        return { ...r, rows: r.rows.map((x) => (x.line === line ? fixed : x)) };
      },
    };
  }

  it("fixes a problem row by typing it again", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Fix line 5" }));
    const editor = screen.getByRole("group", { name: "Edit line 5" });
    const amount = within(editor).getByLabelText("Amount for line 5", { selector: "input" });
    expect(amount).toHaveValue("lots");
    await user.clear(amount);
    await user.type(amount, "3x8");
    await user.click(within(editor).getByRole("button", { name: "Save line 5" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Edit line 5" })).not.toBeInTheDocument());
    expect(api.called("PUT", "/v1/imports/i1/rows/5")[0].body).toEqual({ date: "2025-03-14", routine: "Pull", name: "Row", amount: "3x8", weight: "5", notes: "" });
    expect(within(screen.getByRole("table", { name: "Parsed rows" })).getByText("Edited")).toBeInTheDocument();
  });

  it("fixes a problem row by manual entry", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Fix line 5" }));
    const editor = screen.getByRole("group", { name: "Edit line 5" });
    await user.click(within(within(editor).getByRole("radiogroup", { name: "Amount entry for line 5" })).getByRole("radio", { name: "Manual" }));
    await user.click(within(editor).getByRole("radio", { name: "Drop set" }));
    await user.click(within(within(editor).getByRole("radiogroup", { name: "Weight entry for line 5" })).getByRole("radio", { name: "Manual" }));
    const steps = [40, 30, 20];
    for (const [i, w] of steps.entries()) {
      const box = within(editor).getByLabelText(`Step ${i + 1} weight for line 5`);
      await user.clear(box);
      await user.type(box, String(w));
    }
    await user.click(within(editor).getByRole("button", { name: "Save line 5" }));
    await waitFor(() => expect(api.called("PUT", "/v1/imports/i1/rows/5")).toHaveLength(1));
    expect(api.called("PUT", "/v1/imports/i1/rows/5")[0].body).toMatchObject({ amount: "12>10>8", weight: "40>30>20" });
  });

  it("keeps the editor open with the new reason when the row still can't be read", async () => {
    const { user } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Fix line 5" }));
    const weight = within(screen.getByRole("group", { name: "Edit line 5" })).getByLabelText("Weight for line 5", { selector: "input" });
    await user.clear(weight);
    await user.type(weight, "heavy");
    await user.click(screen.getByRole("button", { name: "Save line 5" }));
    expect(await screen.findByText(/"heavy" isn't a number/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Edit line 5" })).toBeInTheDocument();
  });

  it("edits a row that was read, and keeps supersets to text", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Edit line 4" }));
    const editor = screen.getByRole("group", { name: "Edit line 4" });
    const name = within(editor).getByLabelText("Name for line 4", { selector: "input" });
    await user.clear(name);
    await user.type(name, "Curl + Pushdown");
    expect(within(editor).queryByRole("radiogroup", { name: "Amount entry for line 4" })).not.toBeInTheDocument();
    expect(within(editor).getByText(/Supersets are edited as text/)).toBeInTheDocument();
    await user.click(within(editor).getByRole("button", { name: "Save line 4" }));
    await waitFor(() => expect(api.called("PUT", "/v1/imports/i1/rows/4")).toHaveLength(1));
    expect(api.called("PUT", "/v1/imports/i1/rows/4")[0].body).toMatchObject({ name: "Curl + Pushdown" });
  });

  it("cancels a review", async () => {
    const { user, api } = setup(review(), { "DELETE /v1/imports/:id": [204, null] });
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.called("DELETE", "/v1/imports/i1")).toHaveLength(1));
    expect(await screen.findByRole("heading", { level: 1, name: "Import" })).toBeInTheDocument();
  });

  it("shows an imported file's result with Undo", async () => {
    const done = review({ import: summary({ status: "imported", workouts: 2, entries: 7, sets: 20, exercises_created: 1, aliases_created: 1, problem_rows: 1 }), names: [] });
    const { user, api } = setup(done, {
      "GET /v1/imports/:id/undo-preview": { workouts: 2, entries: 7, sets: 20, routines: [], exercises: [], variations: [], variants: [], supersets: [], aliases: [] },
      "POST /v1/imports/:id/undo": summary({ status: "undone" }),
    });
    const result = await screen.findByRole("list", { name: "Import result" });
    expect(within(result).getByText("2 workouts")).toBeInTheDocument();
    expect(within(result).getByText("1 alias saved")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo import" }));
    await user.click(await within(await screen.findByRole("alertdialog")).findByRole("button", { name: "Undo import" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/undo")).toHaveLength(1));
  });

  it("explains an import that no longer exists", async () => {
    renderApp({ path: "/import/zzz", routes: { ...baseRoutes, "GET /v1/imports/:id": [404, { error: { code: "not_found", message: "Not found." } }] } });
    expect(await screen.findByText("That item no longer exists. It may have been deleted.")).toBeInTheDocument();
  });
});

describe("describeMember", () => {
  const m = (over: Record<string, unknown>) => ({ ...member("x"), ...over }) as Parameters<typeof describeMember>[0];
  it("reads sets as the file's grammar did", () => {
    expect(describeMember(m({}))).toBe("3 × 10 @ 135");
    expect(
      describeMember(m({ sets: [{ segments: [seg(8500, 15)] }, { segments: [seg(8500, 12)] }, { segments: [seg(8500, 12)] }] })),
    ).toBe("3 sets: 15, 12, 12 @ 85");
    expect(
      describeMember(m({ sets: [{ segments: [seg(8500, 5)] }, { segments: [seg(7500, 5)] }, { segments: [seg(6500, 5)] }] })),
    ).toBe("3 × 5 @ 85 / 75 / 65");
    expect(describeMember(m({ bodyweight: true, sets: [{ segments: [seg(2500, 8)] }, { segments: [seg(2500, 8)] }] }))).toBe("2 × 8 @ BW + 25");
    expect(describeMember(m({ assisted: true, sets: [{ segments: [seg(500, 8)] }] }))).toBe("1 × 8 @ Assist 5");
    expect(describeMember(m({ blank_weight: true, bodyweight: false, sets: [{ segments: [seg(0, 15)] }] }))).toBe("1 × 15");
    expect(
      describeMember(m({ tracking: "duration", sets: [0, 1, 2].map(() => ({ segments: [{ weight: 0, reps: null, seconds: 60 }] })) })),
    ).toBe("3 × 60s");
    expect(
      describeMember(m({ style: "drop", sets: [{ segments: [seg(4000, 12), seg(3000, 10), seg(2000, 8)] }] })),
    ).toBe("12 @ 40 → 10 @ 30 → 8 @ 20");
  });
});
