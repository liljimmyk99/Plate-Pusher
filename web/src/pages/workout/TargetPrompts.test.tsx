import { screen, within } from "@testing-library/react";
import type { TargetPrompt } from "@/api";
import { exercise, routine, routineGroup, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, loggedSet, workout } from "../../test/workoutFixtures";
import { workoutServer } from "../../test/workoutServer";

const bench = exercise({ name: "Bench Press" });
const fly = exercise({ name: "Cable Fly" });
const vb = variant(bench, { id: "vb", sets: 1, reps: 10, target_weight: 13500 });
const vf = variant(fly, { id: "vf", style: "drop", sets: 1, reps: null, target_weight: null, steps: [{ reps: 12, target_weight: 12000 }, { reps: 10, target_weight: 10000 }] });

const straightPrompt: TargetPrompt = {
  variant_id: "vb", exercise_name: "Bench Press", display_name: "Bench Press", shown_variation_name: null, style: "straight",
  current_weight: 13500, logged_weight: 14000, current_seconds: null, logged_seconds: null, current_steps: null, logged_steps: null,
};
const dropPrompt: TargetPrompt = {
  variant_id: "vf", exercise_name: "Cable Fly", display_name: "Cable Fly", shown_variation_name: null, style: "drop",
  current_weight: null, logged_weight: null, current_seconds: null, logged_seconds: null, current_steps: [12000, 10000], logged_steps: [13000, 11000],
};

/**
 * Renders the workout screen with a straight and a drop entry that have target prompts, and a third
 * entry not started.
 * @returns What `renderApp` returns, plus `server`, the in-memory workout server.
 */
function setup() {
  const server = workoutServer(
    workout({
      entries: [
        isoEntry("e1", vb, { sets: [loggedSet("vb", [[14000, 10]])], target_prompts: [straightPrompt] }),
        isoEntry("e2", vf, { sets: [loggedSet("vf", [[13000, 12], [11000, 10]])], target_prompts: [dropPrompt] }),
        isoEntry("e3", vb),
      ],
    }),
  );
  const r = renderApp({
    path: "/workout",
    routes: {
      ...server.routes,
      "GET /v1/exercises/:id": bench,
      "GET /v1/routines": { items: [routine({ id: "r1", name: "Push" })] },
      "GET /v1/routine-groups": { items: [routineGroup("g", "Push")] },
      "GET /v1/settings": { weekly_goal: 3 },
      "GET /v1/workouts": { items: [], weeks: [], next_cursor: null },
    },
  });
  return { ...r, server };
}

describe("Target prompts and finish", () => {
  it("asks inline after a finished entry: Update changes the target, logged weights stay", async () => {
    const { user, server } = setup();
    // Resume opens the first open entry (e3); the last finished entry's prompt shows above it.
    const card = await screen.findByRole("region", { name: "Target prompt, Cable Fly" });
    expect(within(card).getByText("Last entry · Cable Fly")).toBeInTheDocument();
    expect(within(within(card).getByRole("list", { name: "Cable Fly target steps" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["120", "100"]);
    expect(within(within(card).getByRole("list", { name: "Cable Fly lifted steps" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["130", "110"]);
    await user.click(within(card).getByRole("button", { name: "Update target" }));
    expect(server.state.decisions).toEqual([{ entry: "e2", decision: "update" }]);
    // The next unanswered prompt takes its place: straight, "Update target to 140?" / "Keep 135".
    const next = await screen.findByRole("region", { name: "Target prompt, Bench Press" });
    expect(within(next).getByText("Update target to 140?")).toBeInTheDocument();
    await user.click(within(next).getByRole("button", { name: "Keep 135" }));
    expect(server.state.decisions.at(-1)).toEqual({ entry: "e1", decision: "keep" });
    expect(screen.queryByRole("region", { name: /Target prompt/ })).not.toBeInTheDocument();
    // Logged sets are untouched either way.
    expect(server.state.workout.entries[0].sets[0].segments[0].weight).toBe(14000);
  });

  it("finishes to a summary listing the unanswered prompts", async () => {
    const { user, server } = setup();
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    expect(await screen.findByRole("heading", { name: "Push" })).toBeInTheDocument();
    expect(screen.getByText("Workout done")).toBeInTheDocument();
    expect(within(screen.getByLabelText("Totals")).getByText("Reps")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2 targets to review" })).toBeInTheDocument();
    await user.click(within(screen.getByRole("region", { name: "Target prompt, Bench Press" })).getByRole("button", { name: "Update" }));
    expect(await screen.findByRole("heading", { name: "1 target to review" })).toBeInTheDocument();
    expect(server.state.decisions).toEqual([{ entry: "e1", decision: "update" }]);
    await user.click(screen.getByRole("link", { name: "Done" }));
    expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
  });

  it("discards only after confirming", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "Workout menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Discard workout" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Discard this workout?" });
    await user.click(within(dialog).getByRole("button", { name: "Keep logging" }));
    expect(api.called("DELETE", "/v1/workouts/w1")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Workout menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Discard workout" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard workout" }));
    expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(api.called("DELETE", "/v1/workouts/w1")).toHaveLength(1);
  });
});
