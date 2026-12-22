import { screen, within } from "@testing-library/react";
import type { WorkoutListItem } from "@/api";
import { exercise, routine, superset, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, loggedSet, ssEntry, workout } from "../../test/workoutFixtures";

const bench = exercise({ name: "Bench Press" });
const row = exercise({ name: "Row" });
const curl = exercise({ name: "Curl" });
const vb = variant(bench, { id: "vb", sets: 3, reps: 10, target_weight: 13500 });
const vr = variant(row, { id: "vr" });
const ca = variant(curl, { id: "ca" });
const cb = variant(row, { id: "cb" });
const ss = superset("ss", [ca, cb]);

/**
 * Builds a finished Push workout for the history list.
 * @param over - Its id, date and week, and any other fields to set.
 * @returns The list item.
 */
const item = (over: Partial<WorkoutListItem> & { id: string; date: string; week_start: string }): WorkoutListItem => ({
  routine_id: "r1",
  routine_name: "Push",
  started_at: `${over.date}T17:00:00.000Z`,
  finished_at: `${over.date}T17:52:00.000Z`,
  entry_count: 3,
  set_count: 9,
  pr_count: 0,
  ...over,
});

const past = workout({
  id: "w2",
  routine_name: "Push",
  date: "2025-03-12",
  started_at: "2025-03-12T17:00:00.000Z",
  finished_at: "2025-03-12T17:52:00.000Z",
  entries: [
    isoEntry("e1", vb, { status: "done", sets: [loggedSet("vb", [[13500, 10]], { id: "x1" }), loggedSet("vb", [[14000, 12], [12000, 10], [10000, 8]], { id: "x2", set_number: 2 })] }),
    isoEntry("e2", vr, { status: "skipped" }),
    ssEntry("e3", ss, { status: "done", sets: [loggedSet("ca", [[3000, 12]], { round_number: 1 }), loggedSet("cb", [[6000, 10]], { round_number: 1 })] }),
    isoEntry("e4", vr, { status: "done", swapped_from: vb, sets: [loggedSet("vr", [[5000, 10]])] }),
  ],
});

/**
 * Renders History over a fake API with two weeks of workouts.
 * @param path - The path to open.
 * @returns What `renderApp` returns.
 */
function setup(path = "/history") {
  return renderApp({
    path,
    routes: {
      "GET /v1/routines": { items: [routine({ id: "r1", name: "Push" })] },
      "GET /v1/workouts": {
        items: [
          item({ id: "w2", date: "2025-03-12", week_start: "2025-03-10" }),
          item({ id: "w1", date: "2025-03-04", week_start: "2025-03-03", routine_id: null, routine_name: null, set_count: 1 }),
        ],
        weeks: [
          { week_start: "2025-03-10", week_end: "2025-03-16", workouts: 2, goal: 3 },
          { week_start: "2025-03-03", week_end: "2025-03-09", workouts: 3, goal: 3 },
        ],
        next_cursor: "2025-03-04_1",
      },
      "GET /v1/workouts/w2": past,
      "PATCH /v1/workouts/:id/entries/:e/sets/:s": past.entries[0],
      "DELETE /v1/workouts/w2": undefined,
    },
  });
}

describe("History", () => {
  it("groups workouts by week with goal progress and labels empty workouts", async () => {
    setup();
    const nov16 = await screen.findByRole("region", { name: "Mar 3–9" });
    expect(within(nov16).getByText("3 of 3 ✓")).toBeInTheDocument();
    expect(within(nov16).getByRole("link", { name: /Tue 4, Empty workout/ })).toBeInTheDocument();
    expect(screen.getAllByText("2 of 3").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Wed 12, Push, 52 min · 9 sets/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load older workouts" })).toBeInTheDocument();
  });

  it("filters by routine (including empty workouts) and date range", async () => {
    const { user, api } = setup();
    await screen.findByRole("link", { name: /Wed 12, Push/ });
    await user.click(screen.getByRole("combobox", { name: "Routine" }));
    await user.click(await screen.findByRole("option", { name: "Empty workouts" }));
    expect(api.called("GET", "/v1/workouts").at(-1)?.query.get("routine_id")).toBe("none");
    await user.type(screen.getByLabelText("From"), "2025-11-01");
    expect(api.called("GET", "/v1/workouts").at(-1)?.query.get("from")).toBe("2025-11-01");
  });

  it("shows a workout beside the list with every set, drop, round, skip and swap", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("link", { name: /Wed 12, Push/ }));
    const detail = await screen.findByRole("article", { name: "Push" });
    expect(within(detail).getByText(/Wednesday, Mar 12, 2025/)).toBeInTheDocument();
    expect(within(detail).getByText("Planned 3 × 10 @ 135")).toBeInTheDocument();
    expect(within(detail).getByText("Set 2: 12@140 > 10@120 > 8@100")).toBeInTheDocument();
    expect(within(detail).getByText("Skipped")).toBeInTheDocument();
    expect(within(detail).getByText("Round 1: A 30 × 12 · B 60 × 10")).toBeInTheDocument();
    expect(within(detail).getByText("Swapped from Bench Press")).toBeInTheDocument();
  });

  it("edits a set and deletes the workout after confirming", async () => {
    const { user, api } = setup("/history/w2");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const weight = screen.getByLabelText("Weight, Bench Press set 1");
    await user.clear(weight);
    await user.type(weight, "137.5");
    await user.click(screen.getByRole("button", { name: "Save Bench Press set 1" }));
    expect(api.called("PATCH", "/v1/workouts/w2/entries/e1/sets/x1")[0].body).toEqual({ segments: [{ weight: 13750, reps: 10 }] });
    await user.click(screen.getByRole("button", { name: "Done editing" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete workout" }));
    expect(api.called("DELETE", "/v1/workouts/w2")).toHaveLength(1);
    expect(await screen.findByRole("heading", { name: "History" })).toBeInTheDocument();
    // Nothing touched a target.
    expect(api.calls.some((c) => c.path.startsWith("/v1/variants"))).toBe(false);
  });
});
