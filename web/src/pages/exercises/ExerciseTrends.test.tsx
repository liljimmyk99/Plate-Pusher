import { screen, within } from "@testing-library/react";
import type { Schemas, VariantProgression } from "@/api";
import { pr } from "../../test/analyticsFixtures";
import { exercise, exercisePage, groups, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";

type Page = Schemas["ExercisePage"];

const bench = exercise({ name: "Bench" });
const v310 = variant(bench, { id: "v310", sets: 3, reps: 10, target_weight: 13500, last_done: "2026-11-16" });
const v58 = variant(bench, { id: "v58", sets: 5, reps: 5, target_weight: 15500, last_done: "2026-11-12" });
const vDrop = variant(bench, {
  id: "vdrop", style: "drop", sets: 1, reps: null, target_weight: null, last_done: "2026-11-14",
  steps: [{ reps: 10, target_weight: 10000 }, { reps: 8, target_weight: 8000 }],
});
const vPlanned = variant(bench, { id: "vplan", sets: 4, reps: 8, target_weight: 14000 });

const pull = exercise({ name: "Pull-up", load: "assisted" });
const vAssist = variant(pull, { id: "vassist", sets: 3, reps: 8, target_weight: 5000, last_done: "2026-11-16" });

const benchPage: Page = exercisePage({
  exercise: bench,
  variants: [v310, v58, vDrop, vPlanned],
  supersets: [],
  overview: {
    e1rm_series: [
      { workout_id: "w1", date: "2026-11-02", e1rm: 17500 },
      { workout_id: "w2", date: "2026-11-16", e1rm: 18666 },
    ],
    weekly: [
      { week_start: "2026-11-02", sets: 3, reps: 30, volume: 405000 },
      { week_start: "2026-11-16", sets: 3, reps: 28, volume: 392000 },
    ],
    last_done: "2026-11-16",
    prs: [pr({ exercise_name: "Bench", value: 14000, previous: 13500 })],
  },
  variant_stats: [
    { variant_id: "v310", best_weight: 14000, best_seconds: null, best_e1rm: 18666, trend: [{ date: "2026-11-02", value: 13500 }, { date: "2026-11-16", value: 14000 }] },
    { variant_id: "v58", best_weight: 15500, best_seconds: null, best_e1rm: 18083, trend: [{ date: "2026-11-12", value: 15500 }] },
    { variant_id: "vdrop", best_weight: 10500, best_seconds: null, best_e1rm: 13500, trend: [{ date: "2026-11-14", value: 10500 }] },
  ],
});

const pullPage: Page = exercisePage({
  exercise: pull,
  variants: [vAssist],
  supersets: [],
  overview: { e1rm_series: [], weekly: [{ week_start: "2026-11-16", sets: 3, reps: 24, volume: 0 }], last_done: "2026-11-16", prs: [] },
  variant_stats: [{ variant_id: "vassist", best_weight: 3500, best_seconds: null, best_e1rm: null, trend: [{ date: "2026-11-02", value: 5000 }, { date: "2026-11-16", value: 3500 }] }],
});

/**
 * Builds one point of a progression, with every value null.
 * @param date - The workout's date, YYYY-MM-DD.
 * @param over - The values to set.
 * @returns The point.
 */
const point = (date: string, over: Partial<VariantProgression["points"][number]>) => ({
  workout_id: `w-${date}`, date, working_weight: null, step_weights: null, seconds: null, e1rm: null,
  target_weight: null, target_steps: null, target_seconds: null, ...over,
});

const progressions: Record<string, VariantProgression> = {
  v310: { variant: v310, lower_is_better: false, points: [
    point("2026-11-02", { working_weight: 13500, e1rm: 17500, target_weight: 13500 }),
    point("2026-11-16", { working_weight: 14000, e1rm: 18666, target_weight: 13500 }),
  ] },
  v58: { variant: v58, lower_is_better: false, points: [point("2026-11-12", { working_weight: 15500, target_weight: 15500 })] },
  vdrop: { variant: vDrop, lower_is_better: false, points: [
    point("2026-11-14", { working_weight: 10500, step_weights: [10500, 8500], target_steps: [10000, 8000] }),
  ] },
  vassist: { variant: vAssist, lower_is_better: true, points: [
    point("2026-11-02", { working_weight: 5000, target_weight: 5000 }),
    point("2026-11-16", { working_weight: 3500, target_weight: 5000 }),
  ] },
};

/**
 * Renders an exercise page with trends over a fake API.
 * @param path - The path to open.
 * @param page - Bench's page.
 * @returns What `renderApp` returns.
 */
function render(path: string, page = benchPage) {
  return renderApp({
    path,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises/:id/page": (req: { params: { id: string } }) => (req.params.id === pull.id ? pullPage : page),
      "GET /v1/variants/:id/progression": (req: { params: { id: string } }) => progressions[req.params.id],
      "GET /v1/variants/:id/history": (req: { params: { id: string } }) => ({
        items: req.params.id === "v310" ? [
          { workout_id: "w2", date: "2026-11-16", routine_name: "Push A", sets: [
            { id: "s1", variant_id: "v310", set_number: 1, round_number: null, client_id: null, segments: [{ weight: 14000, reps: 10, seconds: null }] },
            { id: "s2", variant_id: "v310", set_number: 2, round_number: null, client_id: null, segments: [{ weight: 14000, reps: 8, seconds: null }] },
          ] },
        ] : [],
        next_cursor: null,
      }),
    },
  });
}

describe("Exercise page trends", () => {
  it("shows the overview: last done, best e1RM, the e1RM line, weekly volume and PRs", async () => {
    render(`/exercises/${bench.id}`);
    const overview = await screen.findByRole("region", { name: "Overview" });
    expect(within(overview).getByRole("group", { name: "Last done" })).toHaveTextContent("Nov 16");
    expect(within(overview).getByRole("group", { name: "Best est. 1RM" })).toHaveTextContent("186.66");
    const e1rm = within(overview).getByRole("table", { name: "Bench: best estimated 1RM per workout" });
    expect(within(e1rm).getAllByRole("row")).toHaveLength(3);
    expect(within(overview).getByRole("table", { name: "Bench: volume per week" })).toHaveTextContent("4,050");
    expect(within(overview).getByRole("list", { name: "Bench PRs" })).toBeInTheDocument();
  });

  it("gives each variant with history its best and a sparkline, and planned ones neither", async () => {
    render(`/exercises/${bench.id}`);
    const card = await screen.findByRole("article", { name: "3 × 10" });
    expect(card).toHaveTextContent("Best 140 · est. 1RM 186.66");
    expect(within(card).getByRole("img", { name: "Working weight: 135 to 140 over the last 2 workouts" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Progression of 3 × 10" })).toHaveAttribute("href", `/exercises/${bench.id}/variants/v310`);
    const planned = screen.getByRole("article", { name: "4 × 8" });
    expect(planned).toHaveTextContent("Planned · no history yet");
    expect(within(planned).queryByRole("img")).not.toBeInTheDocument();
    expect(within(planned).queryByRole("link", { name: /Progression/ })).not.toBeInTheDocument();
  });

  it("opens a variant: progression with the target step line and e1RM, and its history", async () => {
    render(`/exercises/${bench.id}/variants/v310`);
    const detail = await screen.findByRole("region", { name: "Bench · 3 × 10" });
    const table = await within(detail).findByRole("table", { name: "Bench · 3 × 10: progression" });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "Working weight", "Target", "Est. 1RM"]);
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("140135186.66");
    const history = await within(detail).findByRole("list", { name: "3 × 10 history" });
    expect(history).toHaveTextContent("Nov 16 · Push A");
    expect(history).toHaveTextContent("140 × 10, 140 × 8");
    expect(within(detail).getByRole("link", { name: "Back, close variant" })).toHaveAttribute("href", `/exercises/${bench.id}`);
    expect(screen.getByRole("link", { name: "Progression of 3 × 10" })).toHaveAttribute("aria-current", "true");
  });

  it("plots each drop step as its own line", async () => {
    render(`/exercises/${bench.id}/variants/vdrop`);
    const table = await screen.findByRole("table", { name: /: progression$/ });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "Step 1", "Step 2", "Target (step 1)"]);
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("10585100");
  });

  it("compares variants on one chart", async () => {
    const { user } = render(`/exercises/${bench.id}/variants/v310`);
    const detail = await screen.findByRole("region", { name: "Bench · 3 × 10" });
    await user.click(within(detail).getByRole("checkbox", { name: "5 × 5" }));
    const table = await within(detail).findByRole("table", { name: "Bench: working weight of 2 variants" });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "3 × 10", "5 × 5"]);
    expect(within(table).getAllByRole("row")).toHaveLength(4); // three dates
  });

  it("offers only variants with the same load to compare", async () => {
    const helped = { ...v58, id: "vhelped", load: "assisted" as const, sets: 4, reps: 6 };
    const page = {
      ...benchPage,
      variations: benchPage.variations.map((x) => ({ ...x, variants: [...x.variants, helped] })),
      variant_stats: [...benchPage.variant_stats, { ...benchPage.variant_stats[1], variant_id: "vhelped" }],
    };
    render(`/exercises/${bench.id}/variants/v310`, page);
    const detail = await screen.findByRole("region", { name: "Bench · 3 × 10" });
    expect(within(detail).getByRole("checkbox", { name: "5 × 5" })).toBeInTheDocument();
    expect(within(detail).queryByRole("checkbox", { name: "4 × 6" })).not.toBeInTheDocument();
  });

  it("labels assisted exercises lower is better, without an estimated 1RM", async () => {
    render(`/exercises/${pull.id}/variants/vassist`);
    const card = await screen.findByRole("article", { name: "3 × 8" });
    expect(within(card).getByRole("img", { name: /Assistance \(lower is better\): Assist 50 to Assist 35/ })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: /: progression$/ });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "Assistance", "Target"]);
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("Assist 35Assist 50");
    expect(screen.getAllByText("Lower is better").length).toBeGreaterThan(0);
    expect(screen.getByText("No estimated 1RM for assisted exercises")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Pull-up: reps per week" })).toHaveTextContent("24");
  });
});
