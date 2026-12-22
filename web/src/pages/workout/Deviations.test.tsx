import { screen, within } from "@testing-library/react";
import { exercise, groups, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, workout } from "../../test/workoutFixtures";
import { workoutServer } from "../../test/workoutServer";

const bench = exercise({ name: "Bench Press" });
const dip = exercise({ name: "Dip", load: "bodyweight" });
const row = exercise({ name: "Row" });
const vBench = variant(bench, { id: "vb", sets: 3, reps: 10, target_weight: 13500 });
const vDip = variant(dip, { id: "vd", sets: 3, reps: 8, target_weight: 0 });
const vRow = variant(row, { id: "vr", sets: 3, reps: 12, target_weight: 6000 });

/**
 * Renders the workout screen over the in-memory workout server, with exercises to swap in.
 * @param entries - The workout's entries.
 * @returns What `renderApp` returns, plus `server`.
 */
function setup(entries = [isoEntry("e1", vBench), isoEntry("e2", vRow)]) {
  const server = workoutServer(workout({ entries }), [vBench, vDip, vRow]);
  const r = renderApp({
    path: "/workout",
    routes: {
      ...server.routes,
      "GET /v1/exercises/:id": bench,
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises": { items: [bench, dip, row] },
      "GET /v1/variants": (req: { query: URLSearchParams }) => ({
        items: [vBench, vDip, vRow].filter((v) => v.exercise_id === req.query.get("exercise_id")),
      }),
    },
  });
  return { ...r, server };
}

describe("Deviations", () => {
  it("skips an entry and undoes the skip", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "Entry menu, Bench Press" }));
    await user.click(await screen.findByRole("menuitem", { name: "Skip" }));
    expect(await screen.findByText("Skipped")).toBeInTheDocument();
    expect(api.called("POST", "/v1/workouts/w1/entries/e1/skip")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Entry menu, Bench Press" }));
    await user.click(await screen.findByRole("menuitem", { name: "Undo skip" }));
    expect(await screen.findByRole("button", { name: "Done, set 1" })).toBeInTheDocument();
  });

  it("swaps an exercise through the picker and shows what it was swapped from", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "Entry menu, Bench Press" }));
    await user.click(await screen.findByRole("menuitem", { name: "Swap exercise" }));
    const dialog = await screen.findByRole("dialog", { name: "Swap Bench Press" });
    await user.click(await within(dialog).findByRole("button", { name: /^Dip/ }));
    await user.click(await within(dialog).findByRole("button", { name: /^Add Dip · 3 × 8/ }));
    expect(await screen.findByRole("heading", { name: "Dip" })).toBeInTheDocument();
    expect(screen.getByText("Swapped from Bench Press")).toBeInTheDocument();
    expect(api.called("POST", "/v1/workouts/w1/entries/e1/swap")[0].body).toEqual({ variant_id: "vd" });
    // Sets now prefill from the substitute: bodyweight, added weight 0.
    expect(screen.getByLabelText("Added lb, set 1")).toHaveValue("0");
  });

  it("adds an exercise that isn't in the routine and jumps to it", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "Workout menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add exercise" }));
    const dialog = await screen.findByRole("dialog", { name: "Add exercise" });
    await user.click(await within(dialog).findByRole("button", { name: /^Dip/ }));
    await user.click(await within(dialog).findByRole("button", { name: /^Add Dip · 3 × 8/ }));
    expect(await screen.findByRole("heading", { name: "Dip" })).toBeInTheDocument();
    expect(screen.getByText(/entry 3 of 3/)).toBeInTheDocument();
    expect(api.called("POST", "/v1/workouts/w1/entries")[0].body).toEqual({ variant_id: "vd" });
  });

  it("says a new exercise or superset goes to the workout, not the routine", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Workout menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add superset" }));
    expect(await screen.findByRole("button", { name: "Add superset to workout" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Workout menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add exercise" }));
    await user.click(await screen.findByRole("button", { name: /New exercise/ }));
    expect(screen.getByRole("button", { name: "Create & add to workout" })).toBeInTheDocument();
    expect(screen.getByText("For this workout")).toBeInTheDocument();
  });

  it("reorders what's left for this workout only", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "Workout menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Reorder" }));
    await user.click(await screen.findByRole("button", { name: "Move Row" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to top" }));
    expect(api.called("PUT", "/v1/workouts/w1/entries/order")[0].body).toEqual({ ids: ["e2", "e1"] });
    // Still on the entry being logged, now second.
    expect(await screen.findByText(/entry 2 of 2/)).toBeInTheDocument();
    // No routine route is ever called.
    expect(api.calls.some((c) => c.path.startsWith("/v1/routines"))).toBe(false);
  });

  it("adds a note to an entry", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Entry menu, Bench Press" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add note" }));
    await user.type(await screen.findByRole("textbox", { name: "Note" }), "Paused reps");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Note: Paused reps")).toBeInTheDocument();
  });

  it("offers Add exercise and Add superset on an empty workout", async () => {
    const { user } = setup([]);
    expect(await screen.findByText("No exercises yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ Add exercise" }));
    expect(await screen.findByRole("dialog", { name: "Add exercise" })).toBeInTheDocument();
  });
});
