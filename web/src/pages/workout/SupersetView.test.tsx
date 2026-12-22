import { screen } from "@testing-library/react";
import { supersetRounds } from "@/lib/logging";
import { exercise, superset, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { loggedSet, ssEntry, workout } from "../../test/workoutFixtures";
import { workoutServer } from "../../test/workoutServer";

const curl = exercise({ name: "Bicep Curl" });
const push = exercise({ name: "Tricep Pushdown" });
const a = variant(curl, { id: "va", sets: 2, reps: 12, target_weight: 3000 });
const b = variant(push, {
  id: "vb",
  style: "drop",
  sets: 2,
  reps: null,
  target_weight: null,
  steps: [
    { reps: 12, target_weight: 6000 },
    { reps: 10, target_weight: 5000 },
  ],
});
const ss = superset("ss1", [a, b]);

/**
 * Renders the workout screen with one superset, over the in-memory workout server.
 * @param sets - The sets already logged.
 * @returns What `renderApp` returns, plus `server`.
 */
function setup(sets = [] as ReturnType<typeof loggedSet>[]) {
  const server = workoutServer(workout({ entries: [ssEntry("e1", ss, { sets })] }));
  const r = renderApp({ path: "/workout", routes: { ...server.routes, "GET /v1/exercises/:id": curl } });
  return { ...r, server };
}

describe("Superset rounds", () => {
  it("counts rounds and finds the current one", () => {
    const e = ssEntry("e", ss, {
      sets: [loggedSet("va", [[1, 1]], { round_number: 1 }), loggedSet("vb", [[1, 1], [1, 1]], { round_number: 1 }), loggedSet("va", [[1, 1]], { round_number: 2 })],
    });
    expect(supersetRounds(e)).toEqual({ total: 2, done: [true, false], current: 2 });
  });

  it("logs one set per member per round, with a drop-set member's steps, then opens the next round", async () => {
    const { user, api } = setup();
    expect(await screen.findByRole("heading", { name: "Bicep Curl + Tricep Pushdown" })).toBeInTheDocument();
    expect(screen.getByText("Round 1 of 2")).toBeInTheDocument();
    expect(screen.getByText("A · Bicep Curl")).toBeInTheDocument();
    expect(screen.getByText("2 × 12 @ 30")).toBeInTheDocument();
    expect(screen.getByText("B · Tricep Pushdown")).toBeInTheDocument();
    expect(screen.getByLabelText("lb, B, set 1 step 2")).toHaveValue("50");

    await user.click(screen.getByRole("button", { name: "Done, A, set 1" }));
    await user.click(screen.getByRole("button", { name: "Done, B, set 1" }));
    expect(await screen.findByText("Round 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Round 1, done" })).toBeInTheDocument();
    const posts = api.called("POST", "/v1/workouts/w1/entries/e1/sets");
    expect(posts.map((p) => p.body)).toMatchObject([
      { variant_id: "va", round_number: 1, segments: [{ weight: 3000, reps: 12 }] },
      {
        variant_id: "vb",
        round_number: 1,
        segments: [
          { weight: 6000, reps: 12 },
          { weight: 5000, reps: 10 },
        ],
      },
    ]);
    // Round 2 is fresh; going back to round 1 shows what was logged.
    expect(screen.getByRole("button", { name: "Done, A, set 2" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Round 1, done" }));
    expect(screen.getByRole("listitem", { name: "B, Set 1 done: 12@60 > 10@50" })).toBeInTheDocument();
  });

  it("adds a round after the planned ones", async () => {
    /**
     * Builds a logged set of a round.
     * @param v - The id of the member's variant.
     * @param r - The round number.
     * @returns The set.
     */
    const done = (v: string, r: number) => loggedSet(v, [[100, 1]], { round_number: r });
    const { user } = setup([done("va", 1), done("vb", 1), done("va", 2), done("vb", 2)]);
    await user.click(await screen.findByRole("button", { name: "+ Add round" }));
    expect(screen.getByText("Round 3 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done, A, set 3" })).toBeInTheDocument();
  });
});
