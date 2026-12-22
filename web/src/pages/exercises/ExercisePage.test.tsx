import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import type { ExercisePageData } from "@/api";
import { pr } from "../../test/analyticsFixtures";
import { exercise, exercisePage, gid, groups, superset, variant } from "../../test/libraryFixtures";

const curl = exercise({
  name: "Curl",
  variations: [
    { id: "std", exercise_id: "e-curl", name: "Standing", sort_order: 1, archived: false, notes: "Elbows in\nSlow down" },
    { id: "inc", exercise_id: "e-curl", name: "Incline bench", sort_order: 2, archived: false, notes: null },
  ],
});

const push = exercise({ name: "Pushdown" });
const v314 = variant(curl, { id: "v314", variation_id: "std", sets: 3, reps: 14, target_weight: 2500, used_by: [{ id: "r1", name: "Arms A" }] });
const v410 = variant(curl, { id: "v410", variation_id: "std", sets: 4, reps: 10, target_weight: 3000, used_by: [{ id: "r2", name: "Arms B" }, { id: "r3", name: "Pull" }] });
const vDrop = variant(curl, { id: "vdrop", variation_id: "inc", style: "drop", sets: 1, reps: null, target_weight: null,
  steps: [{ reps: 10, target_weight: 2500 }, { reps: 8, target_weight: 2000 }, { reps: 6, target_weight: 1500 }] });
const vOld = variant(curl, { id: "vold", variation_id: "std", sets: 5, reps: 5, archived: true });
const inSS = variant(curl, { id: "vss", variation_id: "std", sets: 3, reps: 12, target_weight: 3000 });
const ss = superset("s1", [inSS, variant(push, { id: "vp" })]);
const page = exercisePage({
  exercise: curl,
  variants: [v314, v410, vOld, vDrop, { ...inSS, superset_id: "s1" }],
  supersets: [ss],
  overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] },
  variant_stats: [],
});

/**
 * Copies an exercise page with new last done dates.
 * @param p - The page.
 * @param done - Each variation's last done date, by variation id; the rest were never done.
 * @returns The copy, whose own last done date is the newest of them.
 */
const withDone = (p: ExercisePageData, done: Record<string, string>): ExercisePageData => ({
  ...p,
  overview: { ...p.overview, last_done: Object.values(done).sort().at(-1) ?? null },
  variations: p.variations.map((r) => ({ ...r, last_done: done[r.variation.id] ?? null })),
});

/**
 * Renders the exercise page over a fake API.
 * @param routes - Extra or replacement routes.
 * @param path - The path to open.
 * @returns What `renderApp` returns.
 */
function render(routes: Record<string, unknown> = {}, path = "/exercises/e-curl") {
  return renderApp({
    path,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises/:id/page": page,
      "PATCH /v1/exercises/:id": curl,
      "PATCH /v1/variations/:id": curl.variations[0],
      "POST /v1/exercises/:id/variations": [201, curl.variations[0]],
      "PUT /v1/exercises/:id/variations/order": [204, null],
      ...routes,
    },
  });
}

/**
 * Finds a variation's row.
 * @param name - The variation's name.
 * @returns The row.
 */
const row = (name: string) => screen.getByRole("group", { name: `Variation ${name}` });

/**
 * Finds the button that opens and closes a variation's row.
 * @param name - The variation's name.
 * @returns The button.
 */
const toggleOf = (name: string) => row(name).querySelector<HTMLElement>("button[aria-expanded]")!;

/**
 * Opens an Edit menu and clicks an item.
 * @param user - The userEvent instance.
 * @param name - The name of the variation or exercise the menu is for.
 * @param item - The item's name.
 */
async function openMenu(user: ReturnType<typeof render>["user"], name: string, item: string) {
  await user.click(screen.getByRole("button", { name: `Edit ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("Exercise page", () => {
  it("shows the muscle groups and counts in the header", async () => {
    render({ "GET /v1/exercises/:id/page": { ...page, exercise: { ...curl, muscle_group_ids: [gid("Arms"), gid("Back")] } } });
    const chips = await screen.findByRole("list", { name: "Muscle groups" });
    expect(await within(chips).findByText("Back")).toBeInTheDocument();
    expect(within(chips).getByText("Arms")).toBeInTheDocument();
    expect(chips).toHaveTextContent("2 variations · 5 variants");
  });

  it("opens the most recently done variation and toggles rows", async () => {
    const { user } = render({ "GET /v1/exercises/:id/page": withDone(page, { std: "2026-11-10", inc: "2026-11-16" }) });
    await screen.findByRole("group", { name: "Variation Standing" });
    expect(toggleOf("Incline bench")).toHaveAttribute("aria-expanded", "true");
    expect(toggleOf("Standing")).toHaveAttribute("aria-expanded", "false");
    expect(within(row("Standing")).queryByRole("article")).not.toBeInTheDocument();
    expect(within(row("Standing")).getByText(/1RM/)).toBeInTheDocument();

    await user.click(toggleOf("Standing"));
    expect(toggleOf("Standing")).toHaveAttribute("aria-expanded", "true");
    expect(within(row("Standing")).getAllByRole("article").length).toBeGreaterThan(0);
    await user.click(toggleOf("Incline bench"));
    expect(toggleOf("Incline bench")).toHaveAttribute("aria-expanded", "false");
    expect(within(row("Incline bench")).queryByRole("article")).not.toBeInTheDocument();
  });

  it("opens the first row and marks rows with no history", async () => {
    render();
    await screen.findByRole("group", { name: "Variation Standing" });
    expect(toggleOf("Standing")).toHaveAttribute("aria-expanded", "true");
    expect(toggleOf("Incline bench")).toHaveAttribute("aria-expanded", "false");
    expect(within(row("Incline bench")).getByText("No history yet")).toBeInTheDocument();
    expect(within(row("Incline bench")).getByText("Weighted · 1 planned variant")).toBeInTheDocument();
  });

  it("edits a variation's notes in place", async () => {
    const { user, api } = render();
    await screen.findByRole("group", { name: "Variation Standing" });
    const howTo = within(row("Standing")).getByRole("region", { name: "How to do it" });
    expect(within(howTo).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Elbows in", "Slow down"]);
    await user.click(within(howTo).getByRole("button", { name: "Edit notes for Standing" }));
    const box = within(howTo).getByRole("textbox", { name: /How-to notes for Standing/ });
    await user.clear(box);
    await user.type(box, "Squeeze");
    await user.click(within(howTo).getByRole("button", { name: "Save notes" }));
    expect(api.called("PATCH", "/v1/variations/std")[0].body).toEqual({ notes: "Squeeze" });
  });

  it("renames and reorders from a row's Edit menu, and adds variations", async () => {
    const { user, api } = render();
    await screen.findByRole("group", { name: "Variation Standing" });
    await openMenu(user, "Standing", "Rename");
    const input = screen.getByRole("textbox", { name: "New name for Standing" });
    await user.clear(input);
    await user.type(input, "Standing cable{Enter}");
    expect(api.called("PATCH", "/v1/variations/std")[0].body).toEqual({ name: "Standing cable" });

    await user.click(screen.getByRole("button", { name: "Edit Standing" }));
    expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Move to top" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(api.called("PUT", "/v1/exercises/e-curl/variations/order")[0].body).toEqual({ ids: ["inc", "std"] });

    await user.click(screen.getByRole("button", { name: /Add variation/ }));
    const sheet = await screen.findByRole("dialog", { name: "Add a variation" });
    await user.type(within(sheet).getByRole("textbox", { name: "New variation" }), "Preacher");
    await user.click(within(sheet).getByRole("button", { name: "Add Preacher" }));
    expect(api.called("POST", "/v1/exercises/e-curl/variations")[0].body).toEqual({ name: "Preacher", load: "weighted", extra_muscle_group_ids: [] });
  });

  it("asks before archiving a variation", async () => {
    const { user, api } = render({ "POST /v1/variations/:id/archive": curl.variations[1] });
    await screen.findByRole("group", { name: "Variation Incline bench" });
    if (toggleOf("Incline bench").getAttribute("aria-expanded") !== "true") await user.click(toggleOf("Incline bench"));
    await openMenu(user, "Incline bench", "Archive");
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Incline bench?" });
    expect(dialog).toHaveTextContent("Curl · Standing → Curl");
    await user.click(within(dialog).getByRole("button", { name: "Archive Incline bench" }));
    expect(api.called("POST", "/v1/variations/inc/archive")).toHaveLength(1);
  });

  it("shows a variation name clash from the server", async () => {
    const { user } = render({
      "PATCH /v1/variations/:id": [409, { error: { code: "variation_exists", message: "This exercise already has a variation with this name." } }],
    });
    await screen.findByRole("group", { name: "Variation Standing" });
    await openMenu(user, "Standing", "Rename");
    await user.type(screen.getByRole("textbox", { name: "New name for Standing" }), "x{Enter}");
    expect(await screen.findByText("This exercise already has a variation with this name.")).toBeInTheDocument();
  });

  it("groups variants by variation, with targets, routines and planned state", async () => {
    const { user } = render();
    const standing = await screen.findByRole("group", { name: "Variation Standing" });
    const cards = within(standing).getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Standing 3 × 14", "Standing 4 × 10"]);
    expect(within(cards[1]).getByText("Target @ 30")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Arms B, Pull · Planned · no history yet")).toBeInTheDocument();
    await user.click(toggleOf("Incline bench"));
    const drop = within(row("Incline bench")).getByRole("article", { name: "Incline bench 10 → 8 → 6" });
    expect(within(drop).getByText("Drop set")).toBeInTheDocument();
    expect(within(drop).getByText("Target @ 25 → 20 → 15")).toBeInTheDocument();
    // Supersets: the other members are named.
    expect(screen.getByRole("heading", { name: "In supersets" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Standing 3 × 12" })).toHaveTextContent("with Pushdown");
  });

  it("hides archived variants behind the filter", async () => {
    const { user } = render();
    await screen.findByRole("group", { name: "Variation Standing" });
    expect(screen.queryByRole("article", { name: "Standing 5 × 5" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(screen.getByRole("article", { name: "Standing 5 × 5" })).toHaveTextContent("Archived");
  });

  it("edits a straight and a drop target in place", async () => {
    const { user, api } = render({ "PATCH /v1/variants/:id": v410 });
    await screen.findByRole("group", { name: "Variation Standing" });
    await user.click(screen.getByRole("button", { name: "Edit target for Standing 4 × 10" }));
    const weight = screen.getByRole("textbox", { name: "Target weight" });
    await user.clear(weight);
    await user.type(weight, "32.5");
    await user.click(screen.getByRole("button", { name: "Save target" }));
    expect(api.called("PATCH", "/v1/variants/v410")[0].body).toEqual({ target_weight: 3250 });

    await user.click(toggleOf("Incline bench"));
    await user.click(screen.getByRole("button", { name: "Edit target for Incline bench 10 → 8 → 6" }));
    const step3 = screen.getByRole("textbox", { name: "Target weight, step 3" });
    await user.clear(step3);
    await user.type(step3, "17.5");
    await user.click(screen.getByRole("button", { name: "Save target" }));
    expect(api.called("PATCH", "/v1/variants/vdrop")[0].body).toEqual({ step_weights: [2500, 2000, 1750] });
  });

  it("adds a rising drop variant and explains an existing scheme", async () => {
    const { user, api } = render({
      "POST /v1/variants": [409, { error: { code: "variant_exists", message: "exists" }, variant: v314 }],
    });
    await screen.findByRole("group", { name: "Variation Standing" });
    await user.click(toggleOf("Incline bench"));
    await user.click(screen.getByRole("button", { name: "Add variant sets × reps or drop set, Incline bench" }));
    const form = screen.getByRole("form", { name: "New Incline bench variant" });
    await user.click(within(form).getByRole("radio", { name: "Drop set" }));
    for (const [i, w] of ["20", "25", "30"].entries()) await user.type(within(form).getByRole("textbox", { name: `Weight, step ${i + 1}` }), w);
    await user.click(within(form).getByRole("button", { name: "Add variant" }));
    expect(api.called("POST", "/v1/variants")[0].body).toEqual({
      variation_id: "inc", style: "drop", sets: 1,
      steps: [{ reps: 10, target_weight: 2000 }, { reps: 8, target_weight: 2500 }, { reps: 6, target_weight: 3000 }],
    });
    expect(await within(form).findByText("Incline bench already has this scheme.")).toBeInTheDocument();
  });
});

describe("Single-variation exercise", () => {
  const pullover = exercise({ name: "Pullover", variations: [{ id: "pv", name: null, notes: "Slight bend in the elbows" }] });
  const p310 = variant(pullover, { id: "p310", sets: 3, reps: 10, target_weight: 4000 });
  const single = exercisePage({
    exercise: pullover,
    variants: [p310],
    supersets: [],
    overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] },
    variant_stats: [],
  });

  it("has no variation rows: notes, load and variant cards sit on the page", async () => {
    const { user, api } = render({ "GET /v1/exercises/:id/page": single }, "/exercises/e-pullover");
    expect(await screen.findByRole("heading", { name: "Variants" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /^Variation/ })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Muscle groups" })).toHaveTextContent("Weighted · weight × reps");
    expect(screen.getByRole("list", { name: "Muscle groups" })).toHaveTextContent("1 variant");
    expect(screen.getAllByRole("article")).toHaveLength(1);

    const howTo = screen.getByRole("region", { name: "How to do it" });
    expect(howTo).toHaveTextContent("Slight bend in the elbows");
    await user.click(within(howTo).getByRole("button", { name: "Edit notes for Pullover" }));
    const box = within(howTo).getByRole("textbox", { name: /How-to notes for Pullover/ });
    await user.clear(box);
    await user.click(within(howTo).getByRole("button", { name: "Save notes" }));
    expect(api.called("PATCH", "/v1/variations/pv")[0].body).toEqual({ notes: null });
  });
});

describe("PRs in each variation's load type", () => {
  const dips = exercise({
    name: "Dips",
    variations: [
      { id: "dw", name: "Weighted", load: "bodyweight" },
      { id: "da", name: "Machine Assisted", load: "assisted" },
      { id: "db", name: "Bench Dips", load: "bodyweight" },
    ],
  });
  const base = exercisePage({
    exercise: dips,
    variants: [
      variant(dips, { id: "dw38", variation_id: "dw", sets: 3, reps: 8, target_weight: 3000 }),
      variant(dips, { id: "da310", variation_id: "da", sets: 3, reps: 10, target_weight: 3000 }),
      variant(dips, { id: "db315", variation_id: "db", sets: 3, reps: 15, target_weight: 0 }),
    ],
    supersets: [],
    overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] },
    variant_stats: [],
  });
  const done = withDone(base, { dw: "2026-11-16", da: "2026-11-12" });
  const dipsPage: ExercisePageData = {
    ...done,
    variations: done.variations.map((r) =>
      r.variation.id === "dw"
        ? { ...r, best_e1rm: 4433, e1rm_series: [{ workout_id: "w1", date: "2026-11-16", e1rm: 4433 }],
            prs: [pr({ kind: "most_reps", load: "bodyweight", value: 8, weight: 3500, previous: 6 })] }
        : r.variation.id === "da"
          ? { ...r, prs: [pr({ kind: "most_reps", load: "assisted", value: 10, weight: 3000, previous: 8 })] }
          : r,
    ),
  };

  it("reads BW + added and Assist, with no 1RM for assisted", async () => {
    render({ "GET /v1/exercises/:id/page": dipsPage }, "/exercises/e-dips");
    await screen.findByRole("group", { name: "Variation Weighted" });
    expect(toggleOf("Weighted")).toHaveTextContent("PR BW + 35 × 8");
    expect(toggleOf("Weighted")).toHaveTextContent("44.33est. 1RM");
    expect(toggleOf("Machine Assisted")).toHaveTextContent("PR Assist 30 × 10");
    expect(toggleOf("Machine Assisted")).toHaveTextContent("no 1RM");
    expect(toggleOf("Machine Assisted")).toHaveTextContent("Assisted · lower is better · 1 variant");
    expect(toggleOf("Bench Dips")).toHaveTextContent("No history yet");
  });
});

describe("Variation notes and groups", () => {
  it("shows a variation's extra groups and edits them", async () => {
    const own = {
      ...curl,
      variations: [{ ...curl.variations[0], extra_muscle_group_ids: [groups[1].id] }, curl.variations[1]],
    };
    const { user, api } = render({ "GET /v1/exercises/:id/page": { ...page, exercise: own, variations: page.variations.map((r, i) => ({ ...r, variation: own.variations[i] })) } });
    await screen.findByRole("group", { name: "Variation Standing" });
    expect(await within(row("Standing")).findByRole("list", { name: "Extra muscle groups for Standing" })).toHaveTextContent(groups[1].name);

    await openMenu(user, "Standing", "Muscle groups");
    const dialog = await screen.findByRole("dialog", { name: "Edit Curl · Standing" });
    await user.click(within(dialog).getByRole("button", { name: groups[1].name, pressed: true }));
    await user.clear(within(dialog).getByLabelText(/How to do it/));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(api.called("PATCH", "/v1/variations/std")[0].body).toEqual({ notes: null, extra_muscle_group_ids: [] });
  });
});

describe("Move or merge a variation", () => {
  const row = exercise({ name: "Row", muscle_group_ids: [gid("Back")], variations: [{ id: "row", name: null }] });
  const dips = exercise({ name: "Dips", variations: [{ id: "dips", name: null, load: "bodyweight" }] });
  const both = variant(curl, { id: "inc314", variation_id: "inc", sets: 3, reps: 14, target_weight: 1500 });
  const routes = {
    "GET /v1/exercises": { items: [curl, row, dips] },
    "GET /v1/variants": { items: [v314, both] },
    "POST /v1/variations/:id/move": curl,
  };

  /**
   * Renders the page and opens Move or merge for Standing.
   * @param over - Routes that replace this suite's.
   * @returns What `render` returns, plus the open `dialog`.
   */
  async function start(over: Record<string, unknown> = {}) {
    const r = render({ ...routes, ...over });
    await screen.findByRole("group", { name: "Variation Standing" });
    await openMenu(r.user, "Standing", "Move or merge…");
    return { ...r, dialog: await screen.findByRole("dialog", { name: "Move or merge Standing" }) };
  }

  it("merges into another variation after saying what combines", async () => {
    const { user, api, dialog } = await start();
    expect(within(dialog).queryByRole("radio", { name: /own variation/ })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Merge into Incline bench" }));
    await user.click(await within(dialog).findByRole("button", { name: "Continue" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Merge Standing into Incline bench?" });
    expect(confirm).toHaveTextContent("Both have 3 × 14. They become one, with both histories, and keep Incline bench's target");
    expect(confirm).toHaveTextContent("This can't be undone.");
    expect(api.called("POST", "/v1/variations/std/move")).toHaveLength(0);
    await user.click(within(confirm).getByRole("button", { name: "Merge variation" }));
    expect(api.called("POST", "/v1/variations/std/move")[0].body).toEqual({ into_id: "inc", keep_muscle_groups: false });
  });

  it("moves to another exercise, naming both and keeping its muscle groups", async () => {
    const { user, api, dialog } = await start();
    await user.click(within(dialog).getByRole("button", { name: "Other exercise" }));
    await user.type(within(dialog).getByRole("searchbox"), "ro");
    await user.click(await within(dialog).findByRole("button", { name: "Row" }));
    await user.click(within(dialog).getByRole("radio", { name: "Keep it as its own variation" }));
    const existing = within(dialog).getByRole("textbox", { name: "Name the variation Row already has" });
    await user.clear(existing);
    await user.type(existing, "standing");
    expect(within(dialog).getByText("Row already has a variation with this name.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.clear(existing);
    await user.type(existing, "Barbell");
    await user.click(within(dialog).getByRole("checkbox", { name: "Keep counting toward Arms" }));
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Move variation" }));
    expect(api.called("POST", "/v1/variations/std/move")[0].body).toEqual({
      exercise_id: "e-row", name: "Standing", existing_variation_name: "Barbell", keep_muscle_groups: true,
    });
  });

  it("won't merge different loads, and shows a refusal from the server", async () => {
    const { user, dialog } = await start({
      "POST /v1/variations/:id/move": [409, { error: { code: "variation_merge_superset", message: "A superset uses both variations." } }],
    });
    await user.click(within(dialog).getByRole("button", { name: "Other exercise" }));
    await user.click(await within(dialog).findByRole("button", { name: "Dips" }));
    const merge = within(dialog).getByRole("radio", { name: /Merge into Dips/ });
    expect(merge).toBeDisabled();
    expect(merge).toHaveTextContent("Can't combine: it's bodyweight, weight × reps, this is weighted, weight × reps");
    await user.click(within(dialog).getByRole("button", { name: "Other exercise" }));
    await user.click(within(dialog).getByRole("button", { name: /^Curl/ }));
    await user.click(within(dialog).getByRole("radio", { name: "Merge into Incline bench" }));
    await user.click(await within(dialog).findByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Merge variation" }));
    expect(await screen.findByText("A superset uses both variations.")).toBeInTheDocument();
  });

  it("folds a single-variation exercise into another from the exercise's Edit menu", async () => {
    const single = exercisePage({ exercise: row, variants: [], supersets: [], overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] }, variant_stats: [] });
    const { user, api } = render({ ...routes, "GET /v1/exercises/:id/page": single }, "/exercises/e-row");
    await screen.findByRole("heading", { name: "Variants" });
    await openMenu(user, "Row", "Move or merge…");
    const dialog = await screen.findByRole("dialog", { name: "Move or merge Row" });
    await user.click(await within(dialog).findByRole("button", { name: "Curl" }));
    await user.click(within(dialog).getByRole("radio", { name: "Merge into Standing" }));
    await user.click(await within(dialog).findByRole("button", { name: "Continue" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Merge Row into Curl · Standing?" });
    expect(confirm).toHaveTextContent("Row is removed from your library.");
    expect(confirm).toHaveTextContent("Its past sets stop counting toward Back.");
    await user.click(within(confirm).getByRole("button", { name: "Merge variation" }));
    expect(api.called("POST", "/v1/variations/row/move")[0].body).toEqual({ into_id: "std", keep_muscle_groups: false });
  });
});
