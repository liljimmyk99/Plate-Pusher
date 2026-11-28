import { screen, waitFor, within } from "@testing-library/react";
import { addDays, localToday, weekStartOf } from "@/lib/dates";
import { exercise, routine, routineGroup, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, loggedSet, workout } from "../../test/workoutFixtures";

const monday = weekStartOf(localToday());
const listItem = (id: string, date: string, name: string | null) => ({
  id,
  routine_id: name ? "r" : null,
  routine_name: name,
  date,
  started_at: `${date}T10:00:00.000Z`,
  finished_at: `${date}T11:00:00.000Z`,
  entry_count: 3,
  set_count: 9,
  week_start: monday,
});

const v = variant(exercise({ name: "Squat" }), { id: "v1", sets: 2 });

function render(routines: ReturnType<typeof routine>[], opts: { current?: ReturnType<typeof workout> | null; week?: ReturnType<typeof listItem>[] } = {}) {
  const week = opts.week ?? [];
  const state = { current: opts.current ?? null };
  return renderApp({
    path: "/",
    routes: {
      "GET /v1/routines": { items: routines },
      "GET /v1/routine-groups": { items: [routineGroup("rg1", "Legs")] },
      "GET /v1/settings": { weekly_goal: 3 },
      "GET /v1/workouts/current": () => ({ workout: state.current }),
      "GET /v1/workouts": (req: { query: URLSearchParams }) => ({
        items: req.query.get("from") ? week : week.slice(0, Number(req.query.get("limit") ?? 20)),
        weeks: [],
        next_cursor: null,
      }),
      "POST /v1/workouts": (req: { body: { routine_id?: string } }) => {
        state.current = workout({ id: "new", routine_name: req.body.routine_id ? "Legs B" : null, entries: [] });
        return [201, state.current];
      },
    },
  });
}

describe("Today", () => {
  it("keeps the user's order, marks the one Suggested routine, and starts a workout from it", async () => {
    const { user, api } = render([
      routine({ id: "a", name: "Legs A", group_id: "rg1" }),
      routine({ id: "b", name: "Legs B", group_id: "rg1", suggested: true }),
      routine({ id: "c", name: "Loose" }),
    ]);
    const list = await screen.findByRole("list", { name: "Routines" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("aria-label"))).toEqual(["Legs A", "Legs B (suggested)", "Loose"]);
    expect(within(items[1]).getByText("Suggested")).toBeInTheDocument();
    expect(within(items[0]).getByText("Legs · 1 item · never done")).toBeInTheDocument();
    await user.click(within(items[1]).getByRole("button", { name: "Start Legs B" }));
    expect(api.called("POST", "/v1/workouts")[0].body).toEqual({ routine_id: "b", date: localToday() });
    // The workout screen. It re-asks the server on arrival, so query afresh rather than hold one node.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Legs B" })).toBeInTheDocument(), { timeout: 3000 });
  });

  it("starts an empty workout with the device's local date", async () => {
    const { user, api } = render([]);
    await user.click(await screen.findByRole("button", { name: "Start Empty Workout" }));
    expect(api.called("POST", "/v1/workouts")[0].body).toEqual({ date: localToday() });
    await waitFor(() => expect(screen.getByText("No exercises yet")).toBeInTheDocument(), { timeout: 3000 });
  });

  it("shows the workout in progress with Resume, and blocks starting another", async () => {
    const current = workout({
      routine_name: "Push",
      entries: [isoEntry("e1", v, { sets: [loggedSet("v1", [[1, 1]]), loggedSet("v1", [[1, 1]])] }), isoEntry("e2", { ...v, exercise_name: "Lunge" })],
    });
    render([routine({ id: "a", name: "Legs A" })], { current });
    const card = await screen.findByRole("region", { name: "Workout in progress" });
    expect(within(card).getByText("1 of 2 done · next: Lunge")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Resume workout" })).toHaveAttribute("href", "/workout");
    expect(await screen.findByRole("button", { name: "Start Legs A" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start Empty Workout" })).toBeDisabled();
  });

  it("shows this week's goal progress, days trained and the last workout", async () => {
    render([], { week: [listItem("w2", addDays(monday, 2), "Pull Day"), listItem("w1", monday, null)] });
    expect(await screen.findByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Trained Monday, Wednesday" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Last workout: Pull Day/ })).toHaveAttribute("href", "/history/w2");
    expect(screen.getByRole("link", { name: "New routine" })).toHaveAttribute("href", "/routines/new");
  });
});
