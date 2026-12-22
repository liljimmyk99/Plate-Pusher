import { act, screen, within } from "@testing-library/react";
import { exercise, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, loggedSet, workout } from "../../test/workoutFixtures";
import { workoutServer } from "../../test/workoutServer";

const bench = exercise({ name: "Bench Press", notes: "Shoulder blades back\nFeet flat" });
const fly = exercise({ name: "Cable Fly" });
const v1 = variant(bench, { id: "v1", sets: 3, reps: 10, target_weight: 13500 });
const drop = variant(fly, {
  id: "v2",
  style: "drop",
  sets: 1,
  reps: null,
  target_weight: null,
  steps: [
    { reps: 12, target_weight: 5000 },
    { reps: 10, target_weight: 4000 },
  ],
});

/**
 * Renders the workout screen over the in-memory workout server.
 * @param entries - The workout's entries.
 * @returns What `renderApp` returns, plus `server`.
 */
function setup(entries = [isoEntry("e1", v1, { last_sets: [loggedSet("v1", [[13500, 10]]), loggedSet("v1", [[13500, 9]])] }), isoEntry("e2", drop)]) {
  const server = workoutServer(workout({ entries }));
  const r = renderApp({
    path: "/workout",
    routes: { ...server.routes, [`GET /v1/exercises/${bench.id}`]: bench, [`GET /v1/exercises/${fly.id}`]: fly },
  });
  return { ...r, server };
}

describe("Workout screen", () => {
  beforeEach(() => localStorage.clear());

  it("shows the entry prefilled from its target and logs a set in one tap", async () => {
    const { user, api } = setup();
    expect(await screen.findByRole("heading", { name: "Bench Press" })).toBeInTheDocument();
    expect(screen.getByText("3 × 10 @ 135")).toBeInTheDocument();
    expect(screen.getByText("Last: 135 × 10, 9")).toBeInTheDocument();
    expect(await screen.findByText("Shoulder blades back")).toBeInTheDocument();
    expect(screen.getByLabelText("lb, set 1")).toHaveValue("135");
    expect(screen.getByLabelText("Reps, set 1")).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByLabelText("lb, set 1")).toHaveAttribute("inputmode", "decimal");

    await user.click(screen.getByRole("button", { name: "Done, set 1" }));
    expect(await screen.findByRole("listitem", { name: "Set 1 done: 135 × 10" })).toBeInTheDocument();
    const [post] = api.called("POST", "/v1/workouts/w1/entries/e1/sets");
    expect(post.body).toMatchObject({ segments: [{ weight: 13500, reps: 10 }] });
    expect((post.body as { client_id: string }).client_id).toBeTruthy();
    // Two rows left to do.
    expect(screen.getByRole("button", { name: "Done, set 3" })).toBeInTheDocument();
  });

  it("titles an entry with the exercise and puts the variation on its own line", async () => {
    const curl = exercise({
      name: "Bicep Curl",
      variations: [
        { id: "ngd", name: "Neutral Grip Dumbbell With A Long Name", notes: "Palms in the whole rep" },
        { id: "rope", name: "Neutral Grip Rope", notes: "Rope notes" },
      ],
    });
    const a = variant(curl, { id: "va", variation_id: "ngd" });
    const b = variant(curl, { id: "vb", variation_id: "rope" });
    const server = workoutServer(workout({ entries: [isoEntry("e1", a), isoEntry("e2", b), isoEntry("e3", v1)] }));
    renderApp({ path: "/workout", routes: { ...server.routes, [`GET /v1/exercises/${curl.id}`]: curl, [`GET /v1/exercises/${bench.id}`]: bench } });
    const title = await screen.findByRole("heading", { name: "Bicep Curl" });
    const name = screen.getByText("Neutral Grip Dumbbell With A Long Name");
    expect(title).not.toContainElement(name);
    expect(title.parentElement).toContainElement(name);
    expect(await screen.findByText("Palms in the whole rep")).toBeInTheDocument();
    expect(screen.queryByText("Rope notes")).not.toBeInTheDocument();
    // Up next: the exercise, then its variation below.
    expect(screen.getByText("Neutral Grip Rope")).toBeInTheDocument();
  });

  it("a single-variation exercise shows just its name", async () => {
    setup();
    const title = await screen.findByRole("heading", { name: "Bench Press" });
    expect(title.parentElement!.querySelectorAll("p")).toHaveLength(0);
    expect(await screen.findByText("How to do it")).toBeInTheDocument();
  });

  it("moves the weight by the weight step from Settings", async () => {
    localStorage.setItem("prefs", JSON.stringify({ weightStep: 250 }));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "More weight, set 1" }));
    expect(screen.getByLabelText("lb, set 1")).toHaveValue("137.5");
    await user.click(screen.getByRole("button", { name: "Less weight, set 1" }));
    await user.click(screen.getByRole("button", { name: "Less weight, set 1" }));
    expect(screen.getByLabelText("lb, set 1")).toHaveValue("132.5");
  });

  it("keeps a failed save on the set with Retry, which reuses its client id", async () => {
    const { user, api, server } = setup();
    server.state.failNext = true;
    await user.click(await screen.findByRole("button", { name: "Done, set 1" }));
    expect(await screen.findByText(/Not saved: Something went wrong/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry set 1" }));
    expect(await screen.findByRole("listitem", { name: "Set 1 done: 135 × 10" })).toBeInTheDocument();
    const posts = api.called("POST", "/v1/workouts/w1/entries/e1/sets");
    expect(posts).toHaveLength(2);
    expect((posts[0].body as { client_id: string }).client_id).toBe((posts[1].body as { client_id: string }).client_id);
  });

  it("resumes with every logged set after a reload", async () => {
    setup([isoEntry("e1", v1, { sets: [loggedSet("v1", [[13500, 10]]), loggedSet("v1", [[14000, 8]])] })]);
    expect(await screen.findByRole("listitem", { name: "Set 2 done: 140 × 8" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done, set 3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Done, set 1" })).not.toBeInTheDocument();
  });

  it("undoes a logged set back into a row", async () => {
    const { user, api } = setup([isoEntry("e1", v1, { sets: [loggedSet("v1", [[14000, 8]], { id: "x1" })] })]);
    await user.click(await screen.findByRole("button", { name: "Undo set 1" }));
    expect(await screen.findByRole("button", { name: "Done, set 1" })).toBeInTheDocument();
    expect(screen.getByLabelText("lb, set 1")).toHaveValue("140");
    expect(api.called("DELETE", "/v1/workouts/w1/entries/e1/sets/x1")).toHaveLength(1);
  });

  it("adds an unplanned drop to a set and logs it as one set", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "↓ Add drop" }));
    expect(screen.getByLabelText("lb, set 1 step 2")).toHaveValue("130");
    await user.click(screen.getByRole("button", { name: "Done, set 1" }));
    expect(await screen.findByRole("listitem", { name: "Set 1 done: 10@135 > 10@130" })).toBeInTheDocument();
    expect(api.called("POST", "/v1/workouts/w1/entries/e1/sets")[0].body).toMatchObject({
      segments: [
        { weight: 13500, reps: 10 },
        { weight: 13000, reps: 10 },
      ],
    });
  });

  it("prefills a planned drop with its steps and logs the whole drop", async () => {
    const { user, api } = setup();
    await user.click(await screen.findByRole("button", { name: "Next entry" }));
    expect(screen.getByRole("heading", { name: "Cable Fly" })).toBeInTheDocument();
    expect(screen.getByLabelText("lb, set 1")).toHaveValue("50");
    expect(screen.getByLabelText("lb, set 1 step 2")).toHaveValue("40");
    await user.click(screen.getByRole("button", { name: "Done, set 1" }));
    expect(await screen.findByRole("listitem", { name: "Set 1 done: 12@50 > 10@40" })).toBeInTheDocument();
    expect(api.called("POST", "/v1/workouts/w1/entries/e2/sets")).toHaveLength(1);
  });

  it("logs sets from shorthand through the API and shows its errors", async () => {
    const { user, api } = setup();
    const field = await screen.findByLabelText("Shorthand");
    await user.type(field, "bad{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't read that shorthand");
    await user.clear(field);
    await user.type(field, "2x8 @140{Enter}");
    expect(await screen.findByRole("listitem", { name: "Set 2 done: 140 × 8" })).toBeInTheDocument();
    expect(api.called("POST", "/v1/workouts/w1/entries/e1/sets/expand").at(-1)?.body).toMatchObject({ shorthand: "2x8 @140" });
  });

  it("lists every entry a tap away and keeps controls at least 48px", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "All entries" }));
    const list = await screen.findByRole("list", { name: "Entries" });
    await user.click(within(list).getByRole("button", { name: /^Cable Fly/ }));
    expect(screen.getByRole("heading", { name: "Cable Fly" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done, set 1" }).className).toMatch(/\bh-12\b/);
  });

  it("asks for a wake lock while open, unless turned off", async () => {
    const request = vi.fn().mockResolvedValue({ release: vi.fn().mockResolvedValue(undefined) });
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    const first = setup();
    await screen.findByRole("heading", { name: "Bench Press" });
    expect(request).toHaveBeenCalledWith("screen");
    first.unmount();
    request.mockClear();
    localStorage.setItem("prefs", JSON.stringify({ keepAwake: false }));
    setup();
    await screen.findByRole("heading", { name: "Bench Press" });
    await act(async () => undefined);
    expect(request).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "wakeLock");
  });
});
