import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ImportReview, ImportRow, ImportSummary } from "@/api";
import { describeMember } from "@/lib/importText";
import { exercise, groups, importRef, importVariation } from "@/test/libraryFixtures";
import { renderApp } from "@/test/renderApp";

/**
 * Builds an import still in review, with every count 0.
 * @param over - The fields to set.
 * @returns The import's summary.
 */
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
const benchRef = importRef(bench);

/**
 * Builds one parsed segment.
 * @param weight - The weight, in hundredths of a pound.
 * @param reps - The reps.
 * @returns The segment.
 */
const seg = (weight: number, reps: number) => ({ weight, reps, seconds: null, to_failure: false });

/**
 * Builds one exercise of a parsed row: 3 × 10 @ 135.
 * @param name - The exercise's name in the file.
 * @param over - The fields to set.
 * @returns The member.
 */
const member = (name: string, over: Record<string, unknown> = {}) => ({
  name, notes: [], tracking: "weight_reps", style: "straight", bodyweight: false, assisted: false, blank_weight: false,
  sets: [0, 1, 2].map(() => ({ segments: [seg(13500, 10)] })), ...over,
});

/**
 * Builds a ready row of the review.
 * @param line - The row's line number in the file.
 * @param raw - The line as it is in the file.
 * @param name - The exercise's name in the file.
 * @param over - The fields to set.
 * @returns The row.
 */
const row = (line: number, raw: string, name: string, over: Partial<ImportRow> = {}): ImportRow =>
  ({
    line, raw, status: "ok", problem: null, date: "2025-03-14", routine: "Pull", notes: [], members: [member(name)], edited: false,
    cells: { date: "2025-03-14", routine: "Pull", name, amount: "3x10", weight: "135", notes: "" }, ...over,
  }) as ImportRow;

/**
 * Builds a review with two ready rows, one of them a similar name, and a problem row.
 * @param over - The fields to set.
 * @returns The review.
 */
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

  it("takes a file dropped on the upload box", async () => {
    const { api } = renderApp({
      path: "/import",
      routes: { ...baseRoutes, "POST /v1/imports": [201, review()], "GET /v1/imports/:id": review() },
    });
    fireEvent.drop(await screen.findByTestId("file-drop"), { dataTransfer: { files: [new File(["x"], "log.md")] } });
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

  /**
   * Builds the preview of what undoing an import removes.
   * @param over - The fields to set.
   * @returns The preview.
   */
  const preview = (over: Record<string, unknown> = {}) => ({
    workouts: 2, entries: 6, sets: 18, routines: [], exercises: ["Cable Fly", "Lat Row"], variations: [], variants: ["Cable Fly · Standard · 3x12"],
    supersets: ["Bicep Curl + Tricep Pushdown"], aliases: ["Bench-Press"], ...over,
  });

  /**
   * Renders the Import tab with one past import that can be undone.
   * @returns What `renderApp` returns.
   */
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
  /**
   * Renders a review over a fake API that can commit it.
   * @param r - The review to show.
   * @param extra - Extra or replacement routes.
   * @returns What `renderApp` returns.
   */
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
    const table = await screen.findByRole("table", { name: "Rows" });
    expect(within(table).getByText("| 2025-03-14 | Bench-Press | 3x10 | 135 |")).toBeInTheDocument();
    expect(within(table).getAllByText(/3 × 10 @ 135/)).toHaveLength(2);
    const sum = screen.getByRole("list", { name: "Import summary" });
    expect(within(sum).getByText("1 workout")).toBeInTheDocument();
    expect(within(sum).getByText("6 sets")).toBeInTheDocument();
    expect(within(sum).getByText("1 similar name")).toBeInTheDocument();
    expect(within(sum).getByText("1 new exercise")).toBeInTheDocument();
    expect(within(sum).getByText("1 problem row")).toBeInTheDocument();
    // The problem row keeps its raw line and the reason.
    expect(within(table).getByText("| 2025-03-14 | Row | lots | 5 |")).toBeInTheDocument();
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

    await user.click(await within(screen.getByRole("listitem", { name: "Cable Fly" })).findByRole("button", { name: "Chest" }));
    await waitFor(() => expect(button).toBeEnabled());

    await user.click(button);
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [
        { name: "Bench-Press", action: "same", exercise_id: bench.id },
        { name: "Cable Fly", action: "new", muscle_group_ids: ["g2"] },
      ],
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Import done" })).toBeInTheDocument();
  });

  it("'Different' needs a muscle group before it counts as complete", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Different" }));
    expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeDisabled();
    await user.click(await within(screen.getByRole("listitem", { name: "Bench-Press" })).findByRole("button", { name: "Chest" }));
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
    await user.click(await within(screen.getByRole("listitem", { name: "Cable Fly" })).findByRole("button", { name: "Chest" }));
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
    const inc = importVariation(bench, { id: "inc", name: "Incline" });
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
    expect(variation).toHaveTextContent("Bench Press");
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
    await user.click(await screen.findByRole("option", { name: "Bench Press" }));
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

  it("names the unnamed variation too when a new variation is added to its exercise", async () => {
    const solo = exercise({ name: "Lat Pulldown", variations: [{ id: "lat-1", name: null }] });
    const ref = importRef(solo);
    const r = review({
      names: [{ name: "Lat Pulldown", kind: "exact", rows: 1, tracking: "weight_reps", load: "weighted", similar: [], warnings: [], exercise: ref }],
      rows: [row(3, "| Lat Pulldown | 3x10 | 135 |", "Lat Pulldown")],
    });
    const { user, api } = setup(r);
    const item = await screen.findByRole("listitem", { name: "Lat Pulldown" });
    await user.click(within(item).getByRole("combobox", { name: "Variation for Lat Pulldown" }));
    await user.click(await screen.findByRole("option", { name: "New variation…" }));
    await user.type(within(item).getByLabelText("New variation name for Lat Pulldown"), "Wide grip");
    // The exercise's only variation has no name yet, so Import waits for one.
    expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeDisabled();
    expect(screen.getByText("Name the new variation for Lat Pulldown, and the variation it already has.")).toBeInTheDocument();
    await user.type(within(item).getByLabelText("Name for Lat Pulldown's current variation"), " Close grip ");
    await waitFor(() => expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [{ name: "Lat Pulldown", action: "same", variation_name: "Wide grip", existing_variation_name: "Close grip" }],
    });
  });

  it("maps a similar name to the variation it matched, and creates a new exercise with several groups", async () => {
    const curl = exercise({ name: "Bicep Curl", variations: [{ id: "c-std", name: "Standing" }, { id: "c-seat", name: "Seated" }] });
    const ref = { ...importRef(curl), variation: importVariation(curl, { id: "c-seat", name: "Seated" }) };
    const r = review({
      names: [
        { name: "Seated DB Curl", kind: "similar", rows: 1, exercise: null, similar: [ref], tracking: "weight_reps", load: "weighted", warnings: [] },
        review().names[1],
      ],
      rows: [row(3, "| Seated DB Curl | 3x10 | 30 |", "Seated DB Curl"), row(4, "| Cable Fly | 3x12 | 30 |", "Cable Fly")],
    });
    const { user, api } = setup(r);
    const similar = await screen.findByRole("listitem", { name: "Seated DB Curl" });
    expect(within(similar).getByText("Bicep Curl · Seated")).toBeInTheDocument();
    await user.click(within(similar).getByRole("button", { name: "Same exercise" }));
    expect(within(similar).getByRole("combobox", { name: "Variation for Seated DB Curl" })).toHaveTextContent("Seated");
    const fly = screen.getByRole("listitem", { name: "Cable Fly" });
    await user.click(await within(fly).findByRole("button", { name: "Chest" }));
    await user.click(within(fly).getByRole("button", { name: "Shoulders" }));
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [
        { name: "Seated DB Curl", action: "same", exercise_id: curl.id, variation_id: "c-seat" },
        { name: "Cable Fly", action: "new", muscle_group_ids: ["g2", "g4"] },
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
    await user.click(await within(screen.getByRole("listitem", { name: "Cable Fly" })).findByRole("button", { name: "Chest" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Import 1 workout" }));
    await waitFor(() => expect(api.called("POST", "/v1/imports/i1/commit")).toHaveLength(1));
    expect(api.called("POST", "/v1/imports/i1/commit")[0].body).toEqual({
      resolutions: [{ name: "Cable Fly", action: "new", muscle_group_ids: ["g2"] }],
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

  /**
   * Fakes a review whose rows can be edited. POST …/rows/edit answers with the rows read again: ok
   * unless the weight says "heavy".
   * @param start - The review before any edit.
   * @returns The routes to get and edit the review.
   */
  function editRoutes(start: ImportReview = review()) {
    let current = start;
    return {
      "GET /v1/imports/:id": () => current,
      "POST /v1/imports/:id/rows/edit": (req: { body: unknown }) => {
        const { lines, changes } = req.body as { lines: number[]; changes: Partial<ImportRow["cells"]> };
        const rows = current.rows.map((r) => {
          if (!lines.includes(r.line)) return r;
          const cells = { ...r.cells, ...changes };
          const bad = cells.weight === "heavy";
          return {
            ...row(r.line, r.raw, cells.name),
            status: r.status === "skipped" ? "skipped" : bad ? "problem" : "ok",
            problem: bad ? 'The weight "heavy" isn\'t a number' : null,
            ...(bad ? { members: [] } : {}),
            cells,
            edited: true,
          } as ImportRow;
        });
        current = { ...current, rows };
        return { review: current, changed: lines.length, still_with_problems: rows.filter((r) => lines.includes(r.line) && r.status === "problem").length, history: { can_undo: true, can_redo: false } };
      },
    };
  }
  /**
   * Lists the row edits sent so far.
   * @param api - The fake API.
   * @returns The request bodies, in order.
   */
  const sentEdits = (api: ReturnType<typeof setup>["api"]) => api.called("POST", "/v1/imports/i1/rows/edit").map((c) => c.body);
  /**
   * Lists the rows the table shows.
   * @returns The labels of their Edit buttons, such as "Edit line 3".
   */
  const rowsShown = () => within(screen.getByRole("table", { name: "Rows" })).queryAllByRole("button", { name: /^Edit line/ }).map((b) => b.getAttribute("aria-label"));

  /**
   * Builds a review with one row of each status: ready (3), problem (5), skipped (7), edited (8).
   * @returns The review.
   */
  const mixed = () =>
    review({
      rows: [
        ...review().rows.filter((r) => r.line !== 4),
        row(7, "| 2025-03-14 | Squat | 3x5 | 225 |", "Squat", { status: "skipped" }),
        row(8, "| 2025-03-14 | Curl | 3x10 | 30 |", "Curl", { edited: true }),
      ],
    });

  it("filters rows by status and by text", async () => {
    const { user } = setup(mixed());
    const chips = await screen.findByRole("radiogroup", { name: "Show rows" });
    for (const [name, lines] of [["Ready (2)", [3, 8]], ["Problem (1)", [5]], ["Edited (1)", [8]], ["Skipped (1)", [7]], ["All (4)", [3, 5, 7, 8]]] as const) {
      await user.click(within(chips).getByRole("radio", { name }));
      expect(rowsShown()).toEqual(lines.map((l) => `Edit line ${l}`));
    }
    await user.type(screen.getByRole("searchbox", { name: "Search rows" }), "SQUAT");
    expect(rowsShown()).toEqual(["Edit line 7"]);
    await user.type(screen.getByRole("searchbox", { name: "Search rows" }), "zzz");
    expect(screen.getByText(/No rows match/)).toBeInTheDocument();
  });

  it("counts skipped rows apart from problems and shows their badge", async () => {
    setup(mixed());
    const sum = await screen.findByRole("list", { name: "Import summary" });
    expect(within(sum).getByText("6 sets")).toBeInTheDocument();
    expect(within(sum).getByText("1 problem row")).toBeInTheDocument();
    expect(within(sum).getByText("1 skipped row")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Squat/ })).getByText("Skipped")).toBeInTheDocument();
  });

  it("goes back to the first workout when the one to build a routine from disappears", async () => {
    const start = review({
      names: [],
      rows: [
        row(3, "| 2025-03-14 | Pull | Cable Fly | 3x12 | 30 |", "Cable Fly"),
        row(4, "| 2025-03-21 | Legs | Squat | 3x5 | 225 |", "Squat", { cells: { date: "2025-03-21", routine: "Legs", name: "Squat", amount: "3x5", weight: "225", notes: "" }, date: "2025-03-21", routine: "Legs" }),
        row(5, "| 2025-03-28 | Pull | Curl | 3x10 | 30 |", "Curl", { date: "2025-03-28" }),
      ],
    });
    const { user } = setup(start, editRoutes(start));
    const section = await screen.findByRole("region", { name: "Save as a routine too" });
    await user.click(within(section).getByRole("switch", { name: "Save as a routine too" }));
    await user.click(within(section).getByRole("combobox", { name: "Build the routine from" }));
    await user.click(await screen.findByRole("option", { name: "2025-03-21 · Legs" }));
    // The fake reads an edited row back with the default date, which removes that workout.
    await user.click(screen.getByRole("button", { name: "Edit line 4" }));
    await user.type(screen.getByLabelText("Notes for line 4", { selector: "input" }), "x");
    await user.click(screen.getByRole("button", { name: "Save line 4" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(within(section).getByRole("combobox", { name: "Build the routine from" })).toHaveTextContent("2025-03-14 · Pull");
  });

  it("selects rows, keeps them when filtered, and selects all matching", async () => {
    const { user } = setup(mixed());
    const bar = await screen.findByRole("status");
    expect(screen.getByRole("button", { name: "Edit selected" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Select line 3" }));
    await user.click(screen.getByRole("radio", { name: "Problem (1)" }));
    expect(bar).toHaveTextContent("1 row selected (1 not shown)");
    await user.click(screen.getByRole("button", { name: "Select all 1 matching" }));
    expect(bar).toHaveTextContent("2 rows selected (1 not shown)");
    await user.click(screen.getByRole("radio", { name: "All (4)" }));
    await user.click(screen.getByRole("checkbox", { name: "Select all rows shown" }));
    expect(bar).toHaveTextContent("4 rows selected");
    await user.click(screen.getByRole("checkbox", { name: "Select all rows shown" }));
    expect(bar).toHaveTextContent("No rows selected");
    await user.click(screen.getByRole("button", { name: "Select all 4 matching" }));
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(bar).toHaveTextContent("No rows selected");
  });

  it("fixes a problem row by typing it again", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Edit line 5" }));
    const editor = screen.getByRole("dialog", { name: "Edit line 5" });
    const amount = within(editor).getByLabelText("Amount for line 5", { selector: "input" });
    expect(amount).toHaveValue("lots");
    await user.clear(amount);
    await user.type(amount, "3x8");
    await user.click(within(editor).getByRole("button", { name: "Save line 5" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentEdits(api)).toEqual([{ lines: [5], changes: { amount: "3x8" } }]);
    expect(within(screen.getByRole("table", { name: "Rows" })).getByText("Edited")).toBeInTheDocument();
  });

  it("fixes a problem row by manual entry", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Edit line 5" }));
    const editor = screen.getByRole("dialog", { name: "Edit line 5" });
    await user.click(within(within(editor).getByRole("radiogroup", { name: "Amount entry for line 5" })).getByRole("radio", { name: "Manual" }));
    await user.click(within(editor).getByRole("radio", { name: "Drop set" }));
    // Changing the number of steps doesn't save the row.
    await user.click(within(editor).getByRole("button", { name: "Add step" }));
    await user.click(within(editor).getByRole("button", { name: "Remove step" }));
    expect(sentEdits(api)).toEqual([]);
    await user.click(within(within(editor).getByRole("radiogroup", { name: "Weight entry for line 5" })).getByRole("radio", { name: "Manual" }));
    for (const [i, w] of [40, 30, 20].entries()) {
      const box = within(editor).getByLabelText(`Step ${i + 1} weight for line 5`);
      await user.clear(box);
      await user.type(box, String(w));
    }
    await user.click(within(editor).getByRole("button", { name: "Save line 5" }));
    await waitFor(() => expect(sentEdits(api)).toEqual([{ lines: [5], changes: { amount: "12>10>8", weight: "40>30>20" } }]));
  });

  it("keeps the dialog open with the new reason when the row still can't be read", async () => {
    const { user } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Edit line 5" }));
    const weight = screen.getByLabelText("Weight for line 5", { selector: "input" });
    await user.clear(weight);
    await user.type(weight, "heavy");
    await user.click(screen.getByRole("button", { name: "Save line 5" }));
    expect(await within(screen.getByRole("dialog")).findByText(/"heavy" isn't a number/)).toBeInTheDocument();
  });

  it("keeps supersets to text", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Edit line 4" }));
    const editor = screen.getByRole("dialog", { name: "Edit line 4" });
    const name = within(editor).getByLabelText("Name for line 4", { selector: "input" });
    await user.clear(name);
    await user.type(name, "Curl + Pushdown");
    expect(within(editor).queryByRole("radiogroup", { name: "Amount entry for line 4" })).not.toBeInTheDocument();
    expect(within(editor).getByText(/Supersets are edited as text/)).toBeInTheDocument();
    await user.click(within(editor).getByRole("button", { name: "Save line 4" }));
    await waitFor(() => expect(sentEdits(api)).toEqual([{ lines: [4], changes: { name: "Curl + Pushdown" } }]));
  });

  it("changes only the filled fields on many rows", async () => {
    const { user, api } = setup(review(), editRoutes());
    await user.click(await screen.findByRole("button", { name: "Select all 3 matching" }));
    await user.click(screen.getByRole("button", { name: "Edit selected" }));
    const editor = screen.getByRole("dialog", { name: "Edit 3 rows" });
    const apply = within(editor).getByRole("button", { name: "Apply to 3 rows" });
    for (const f of ["Date", "Routine", "Name", "Amount", "Weight", "Notes"]) {
      expect(within(editor).getByLabelText(`${f} for selected rows`, { selector: "input" })).toHaveValue("");
    }
    // Looking at manual entry changes nothing.
    for (const f of ["Amount", "Weight"]) {
      await user.click(within(within(editor).getByRole("radiogroup", { name: `${f} entry for selected rows` })).getByRole("radio", { name: "Manual" }));
    }
    expect(apply).toBeDisabled();
    await user.type(within(editor).getByLabelText("Weight in pounds for selected rows"), "45");
    await user.click(within(editor).getByRole("checkbox", { name: "Clear the note" }));
    await user.click(within(editor).getByRole("checkbox", { name: "Clear the routine" }));
    await user.click(apply);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentEdits(api)).toEqual([{ lines: [3, 4, 5], changes: { routine: "", weight: "45", notes: "" } }]);
    expect(screen.getByRole("status")).toHaveTextContent("Updated 3 rows.");
  });

  it("warns that bulk changes replace a superset's whole cell", async () => {
    const { user } = setup(review({ rows: [row(3, "a", "Curl + Pushdown"), row(4, "b", "Cable Fly")] }));
    await user.click(await screen.findByRole("button", { name: "Select all 2 matching" }));
    await user.click(screen.getByRole("button", { name: "Edit selected" }));
    expect(within(screen.getByRole("dialog")).getByRole("note")).toHaveTextContent("1 of these rows is a superset");
  });

  it("disables Date and Routine for an import without dates", async () => {
    const { user } = setup(review({ needs_date: true }));
    await user.click(await screen.findByRole("button", { name: "Edit line 3" }));
    const editor = screen.getByRole("dialog");
    expect(within(editor).getByLabelText("Date for line 3", { selector: "input" })).toBeDisabled();
    expect(within(editor).getByLabelText("Routine for line 3", { selector: "input" })).toBeDisabled();
  });

  /**
   * Fakes skip, restore, revert, undo and redo on a review, keeping one step each way.
   * @returns The routes.
   */
  function historyRoutes() {
    let current = review();
    let before: ImportReview | null = null;
    let after: ImportReview | null = null;
    const steps: { id: number; action: string; fields: string[]; rows_changed: number; created_at: string; undone: boolean }[] = [];
    /**
     * Builds the answer to an action on rows.
     * @param changed - How many rows changed.
     * @returns The answer, with the review as it is now.
     */
    const answer = (changed: number) => ({ review: current, changed, still_with_problems: 0, history: current.history });
    /**
     * Makes the handler of one row action, which can then be undone.
     * @param action - What to do to the rows sent.
     * @returns The handler, which changes the review and answers with it.
     */
    const act = (action: "skip" | "restore" | "revert") => (req: { body: unknown }) => {
      const { lines } = req.body as { lines: number[] };
      before = current;
      const rows = current.rows.map((r) => {
        if (!lines.includes(r.line)) return r;
        if (action === "skip") return { ...r, status: "skipped" } as ImportRow;
        if (action === "restore") return { ...r, status: "ok" } as ImportRow;
        return { ...r, edited: false };
      });
      // Names come only from rows that will be imported.
      const names = review().names.filter((n) => rows.some((r) => r.status !== "skipped" && r.members.some((m) => m.name === n.name)));
      current = { ...current, rows, names, history: { can_undo: true, can_redo: false } };
      steps.unshift({ id: steps.length + 1, action, fields: [], rows_changed: lines.length, created_at: "2026-12-14T10:00:00.000Z", undone: false });
      return answer(lines.length);
    };
    return {
      "GET /v1/imports/:id": () => current,
      "POST /v1/imports/:id/rows/skip": act("skip"),
      "POST /v1/imports/:id/rows/restore": act("restore"),
      "POST /v1/imports/:id/rows/revert": act("revert"),
      "GET /v1/imports/:id/edits": () => ({ items: steps.map((s) => ({ ...s })), ...current.history, trimmed: false }),
      "POST /v1/imports/:id/edits/undo": () => {
        after = current;
        current = { ...before!, history: { can_undo: false, can_redo: true } };
        steps[0].undone = true;
        return answer(1);
      },
      "POST /v1/imports/:id/edits/redo": () => {
        current = { ...after!, history: { can_undo: true, can_redo: false } };
        steps[0].undone = false;
        return answer(1);
      },
    };
  }

  it("skips and restores rows, updating counts, names and the Import button", async () => {
    const { user, api } = setup(review(), historyRoutes());
    const bar = await screen.findByRole("status");
    const summaryList = screen.getByRole("list", { name: "Import summary" });
    for (const name of ["Skip", "Restore", "Revert to file"]) expect(screen.getByRole("button", { name })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Select line 3" }));
    await user.click(screen.getByRole("checkbox", { name: "Select line 4" }));
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(bar).toHaveTextContent("Skipped 2 rows."));
    expect(api.called("POST", "/v1/imports/i1/rows/skip")[0].body).toEqual({ lines: [3, 4] });
    expect(within(summaryList).getByText("2 skipped rows")).toBeInTheDocument();
    expect(within(summaryList).getByText("0 workouts")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Same exercise" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 0 workouts" })).toBeDisabled();
    expect(screen.getByText("There is nothing to import: every row is skipped or a problem.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(bar).toHaveTextContent("Restored 2 rows."));
    expect(screen.getByText(/1 similar name still to decide/)).toBeInTheDocument();
    expect(within(summaryList).getByText("1 workout")).toBeInTheDocument();
  });

  it("lets Import go ahead once the rows that needed answers are skipped", async () => {
    const { user } = setup(review(), historyRoutes());
    await user.click(await screen.findByRole("button", { name: "Same exercise" }));
    expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Select line 4" }));
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Import 1 workout" })).toBeEnabled());
  });

  it("reverts rows to the file, then undoes, redoes and lists the history", async () => {
    const { user, api } = setup(review(), historyRoutes());
    const bar = await screen.findByRole("status");
    const undo = screen.getByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    expect(undo).toBeDisabled();
    expect(redo).toBeDisabled();
    expect(api.called("GET", "/v1/imports/i1/edits")).toHaveLength(0);

    await user.click(screen.getByRole("checkbox", { name: "Select line 3" }));
    await user.click(screen.getByRole("button", { name: "Revert to file" }));
    await waitFor(() => expect(bar).toHaveTextContent("Reverted 1 row to the file."));
    expect(api.called("POST", "/v1/imports/i1/rows/revert")[0].body).toEqual({ lines: [3] });

    await user.click(undo);
    await waitFor(() => expect(bar).toHaveTextContent("Undone: 1 row changed back."));
    expect(undo).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "History" }));
    let sheet = await screen.findByRole("dialog", { name: "Edit history" });
    expect(await within(sheet).findByRole("listitem")).toHaveTextContent(/Revert to file.*Undone.*1 row changed/);
    await user.keyboard("{Escape}");

    await user.click(redo);
    await waitFor(() => expect(bar).toHaveTextContent("Redone: 1 row changed again."));
    await user.click(screen.getByRole("button", { name: "History" }));
    sheet = await screen.findByRole("dialog", { name: "Edit history" });
    await waitFor(() => expect(within(sheet).getByRole("listitem")).toHaveTextContent("Latest"));
  });

  it("shows why a row action failed", async () => {
    const { user } = setup(review(), {
      "POST /v1/imports/:id/rows/skip": [409, { error: { code: "import_not_in_review", message: "This import has already been imported." } }],
    });
    await user.click(await screen.findByRole("checkbox", { name: "Select line 3" }));
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("This import has already been imported.")).toBeInTheDocument();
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
  /**
   * Builds a parsed member for `describeMember`.
   * @param over - The fields to set.
   * @returns The member.
   */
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
