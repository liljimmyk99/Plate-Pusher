import { screen, within } from "@testing-library/react";
import { pr } from "../../test/analyticsFixtures";
import { exercise, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, loggedSet, workout } from "../../test/workoutFixtures";

const bench = exercise({ name: "Bench" });
const vb = variant(bench, { id: "vb", sets: 1, reps: 10, target_weight: 13500 });

describe("Finish summary", () => {
  it("after a reload, shows the totals with volume and the new PRs", async () => {
    const w = workout({
      id: "w1",
      routine_name: "Push A",
      finished_at: "2026-11-24T18:00:00.000Z",
      entries: [isoEntry("e1", vb, { status: "done", sets: [loggedSet("vb", [[14000, 10]])] })],
    });
    const { api } = renderApp({
      path: "/workout/w1/summary",
      routes: {
        "GET /v1/workouts/:id": w,
        "GET /v1/workouts/:id/summary": {
          workout: w,
          totals: { entries_done: 1, entries_skipped: 0, sets: 1, reps: 10, volume: 140000 },
          unanswered_prompts: [],
          new_prs: [pr(), pr({ kind: "best_e1rm", value: 18666, previous: 18000 })],
        },
      },
    });
    const totals = await screen.findByLabelText("Totals");
    expect(totals).toHaveTextContent("Volume1,400 lb");
    expect(screen.getByRole("heading", { name: "2 new PRs" })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "New PRs" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveAccessibleName("Heaviest: Bench, 140 (was 135)");
    expect(within(list).getAllByRole("listitem")[1]).toHaveAccessibleName("Best est. 1RM: Bench, 186.66 (was 180)");
    expect(api.called("GET", "/v1/workouts/w1/summary")).toHaveLength(1);
  });
});
