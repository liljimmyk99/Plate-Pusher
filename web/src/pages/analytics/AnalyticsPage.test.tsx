import { screen, waitFor, within } from "@testing-library/react";
import type { Schemas, VariantProgression } from "@/api";

type ExercisePage = Schemas["ExercisePage"];
import { PREFS_KEY } from "@/lib/prefs";
import { frequency, pr, weekly } from "../../test/analyticsFixtures";
import { exercise, exercisePage, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";

const bench = exercise({ name: "Bench" });
const pull = exercise({ name: "Pull-up", load: "assisted" });
const vb = variant(bench, { id: "vb", sets: 3, reps: 10, target_weight: 13500 });
const vp = variant(pull, { id: "vp", sets: 3, reps: 8, target_weight: 5000 });

/**
 * Builds the page of an exercise with one variant.
 * @param e - The exercise.
 * @param v - Its variant.
 * @param e1rm - The estimated 1RMs, one workout each, oldest first.
 * @returns The page.
 */
const page = (e: typeof bench, v: typeof vb, e1rm: number[]): ExercisePage =>
  exercisePage({
  exercise: e,
  variants: [v],
  supersets: [],
  overview: {
    e1rm_series: e1rm.map((x, i) => ({ workout_id: `w${i}`, date: `2026-11-0${i + 1}`, e1rm: x })),
    weekly: [],
    last_done: "2026-11-03",
    prs: [],
  },
  variant_stats: [{ variant_id: v.id, best_weight: 14000, best_seconds: null, best_e1rm: null, trend: [] }],
  });

/**
 * Builds a progression of two workouts, from 50 to 35 against a target of 50.
 * @param v - The variant.
 * @param lower - Whether less is better (an assisted variant).
 * @returns The progression.
 */
const progression = (v: typeof vb, lower: boolean): VariantProgression => ({
  variant: v,
  lower_is_better: lower,
  points: [
    { workout_id: "w1", date: "2026-11-02", working_weight: 5000, step_weights: null, seconds: null, e1rm: null, target_weight: 5000, target_steps: null, target_seconds: null },
    { workout_id: "w2", date: "2026-11-09", working_weight: 3500, step_weights: null, seconds: null, e1rm: null, target_weight: 5000, target_steps: null, target_seconds: null },
  ],
});

/**
 * Renders the Analytics page over a fake API with five weeks of data.
 * @param opts - `records`, the recent PRs to show.
 * @returns What `renderApp` returns.
 */
function render(opts: { records?: ReturnType<typeof pr>[] } = {}) {
  return renderApp({
    path: "/analytics",
    routes: {
      "GET /v1/analytics/weekly": weekly([
        { volume: 1_000_000, reps: 100 },
        { volume: 1_000_000, reps: 100 },
        { volume: 1_000_000, reps: 100 },
        { volume: 1_000_000, reps: 100 },
        { volume: 1_200_000, reps: 80, workouts: 2, groups: [{ name: "Chest", volume: 900_000 }, { name: "Back", volume: 300_000 }] },
      ]),
      "GET /v1/analytics/frequency": frequency({ workouts: [3, 3, 3, 3, 2], goal_streak: 4 }),
      "GET /v1/analytics/records": { items: opts.records ?? [] },
      "GET /v1/exercises": { items: [bench, pull] },
      "GET /v1/exercises/:id/page": (req: { params: { id: string } }) =>
        req.params.id === bench.id ? page(bench, vb, [12000, 12600]) : page(pull, vp, []),
      "GET /v1/variants/:id/progression": (req: { params: { id: string } }) => (req.params.id === "vp" ? progression(vp, true) : progression(vb, false)),
    },
  });
}

beforeEach(() => localStorage.clear());

describe("Analytics", () => {
  it("shows the tiles against the 4-week average", async () => {
    const { api } = render();
    const streak = await screen.findByRole("group", { name: "Weekly goal streak" });
    expect(streak).toHaveTextContent("4 weeks");
    expect(screen.getByRole("group", { name: "This week" })).toHaveTextContent("2 / 3");
    expect(screen.getByRole("group", { name: "Volume this week" })).toHaveTextContent("12,000 lb");
    expect(screen.getByRole("group", { name: "Volume this week" })).toHaveTextContent("+20% vs the 4-week average");
    expect(screen.getByRole("group", { name: "Reps this week" })).toHaveTextContent("−20% vs the 4-week average");
    const freqCall = api.called("GET", "/v1/analytics/frequency")[0];
    expect(freqCall.query.get("today")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("says so, instead of −100%, when this week has no workouts yet", async () => {
    renderApp({
      path: "/analytics",
      routes: {
        "GET /v1/analytics/weekly": weekly([{ volume: 1_000_000, reps: 100 }, { volume: 0, reps: 0 }]),
        "GET /v1/analytics/frequency": frequency({ workouts: [3, 0], goal_streak: 1 }),
        "GET /v1/analytics/records": { items: [] },
        "GET /v1/exercises": { items: [] },
      },
    });
    expect(await screen.findByRole("group", { name: "Volume this week" })).toHaveTextContent("No workouts yet this week");
    expect(screen.getByRole("group", { name: "Reps this week" })).not.toHaveTextContent("−100%");
  });

  it("charts workouts per week against the goal, weekly volume and reps, and muscle groups", async () => {
    render();
    expect(await screen.findByRole("img", { name: "Workouts per week" })).toBeInTheDocument();
    expect(screen.getByText("Goal: 3 a week")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Volume per week" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Reps per week" })).toBeInTheDocument();
    const groups = screen.getByRole("table", { name: "Volume by muscle group this week" });
    expect(within(groups).getAllByRole("row")[1]).toHaveTextContent("Chest9,000 lb");
    expect(screen.getByRole("listitem", { name: "Chest: 4 weeks streak, trained this week" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Legs: 0 weeks streak" })).toBeInTheDocument();
  });

  it("puts this week's total, each set once, before the overlapping muscle-group bars", async () => {
    render();
    const card = (await screen.findByRole("heading", { name: "This week" })).closest("section") ?? document.body;
    const total = within(card).getByText("total volume, each set counted once");
    expect(total.parentElement).toHaveTextContent("12,000 lb");
    expect(within(card).getByText("A set can count toward several groups, so these overlap.")).toBeInTheDocument();
    const bars = within(card).getByRole("table", { name: "Volume by muscle group this week" });
    expect(total.compareDocumentPosition(bars) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("charts est. 1RM per variation, never across variations", async () => {
    const curl = exercise({ name: "Curl", variations: [{ id: "c-rope", name: "Rope" }, { id: "c-bar", name: "Barbell" }] });
    const vr = variant(curl, { id: "vr", variation_id: "c-rope" });
    const vbar = variant(curl, { id: "vbar", variation_id: "c-bar" });
    const data = exercisePage({
      exercise: curl,
      variants: [vr, vbar],
      supersets: [],
      overview: { e1rm_series: [{ workout_id: "w1", date: "2026-11-01", e1rm: 5000 }], weekly: [], last_done: "2026-11-01", prs: [] },
      variant_stats: [],
    });
    data.variations[1].e1rm_series = [
      { workout_id: "w2", date: "2026-11-02", e1rm: 9000 },
      { workout_id: "w3", date: "2026-11-03", e1rm: 9500 },
    ];
    const { user } = renderApp({
      path: "/analytics",
      routes: {
        "GET /v1/analytics/weekly": weekly([{ volume: 0, reps: 0 }]),
        "GET /v1/analytics/frequency": frequency(),
        "GET /v1/analytics/records": { items: [] },
        "GET /v1/exercises": { items: [curl] },
        "GET /v1/exercises/:id/page": data,
      },
    });
    const rope = await screen.findByRole("table", { name: "Curl · Rope: best estimated 1RM per workout" });
    expect(within(rope).getAllByRole("row")).toHaveLength(2);
    await user.click(screen.getByRole("combobox", { name: "Variation" }));
    await user.click(await screen.findByRole("option", { name: "Barbell" }));
    const bar = await screen.findByRole("table", { name: "Curl · Barbell: best estimated 1RM per workout" });
    expect(within(bar).getAllByRole("row")).toHaveLength(3);
  });

  it("lists recent PRs, or says there are none", async () => {
    render({
      records: [
        pr(),
        pr({ kind: "most_reps", scope: "variant", variant_id: "vb", variant_label: "3x10", value: 12, weight: 13500, previous: 10 }),
        pr({ kind: "heaviest", exercise_name: "Pull-up", display_name: "Pull-up · Band", load: "assisted", value: 2000, previous: 3500 }),
      ],
    });
    const list = await screen.findByRole("list", { name: "Recent PRs" });
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveAccessibleName(expect.stringMatching(/^Heaviest: Bench, 140 \(was 135\)/));
    expect(items[1]).toHaveAccessibleName(expect.stringMatching(/^Most reps: Bench · 3x10, 12 reps @ 135 \(was 10 reps\)/));
    expect(items[2]).toHaveAccessibleName(expect.stringMatching(/^Least assistance: Pull-up · Band, Assist 20 \(was Assist 35\)/));
  });

  it("no PRs yet", async () => {
    render();
    expect(await screen.findByText("No PRs yet. Beat a previous best and it shows here.")).toBeInTheDocument();
  });

  it("charts progression: estimated 1RM, then working weight with the target, remembering the choice", async () => {
    const { user } = render();
    const e1rm = await screen.findByRole("table", { name: "Bench: best estimated 1RM per workout" });
    expect(within(e1rm).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Open exercise" })).toHaveAttribute("href", `/exercises/${bench.id}`);

    await user.click(screen.getByRole("combobox", { name: "Exercise" }));
    await user.click(await screen.findByRole("option", { name: "Pull-up" }));
    expect(await screen.findByText("No estimated 1RM for assisted exercises")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Working weight" }));
    const table = await screen.findByRole("table", { name: /^Pull-up 3 × 8: working weight per workout/ });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "Assistance", "Target"]);
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("Assist 35Assist 50");
    expect(screen.getByText("Lower is better")).toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(localStorage.getItem(PREFS_KEY)!).analyticsChart).toEqual({ exerciseId: pull.id, mode: "working" }));
  });
});
