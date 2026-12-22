import { screen, waitFor, within } from "@testing-library/react";
import { addDays, localToday, weekStartOf } from "@/lib/dates";
import { exercise, routine, routineGroup, variant } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import { isoEntry, loggedSet, workout } from "../../test/workoutFixtures";

const monday = weekStartOf(localToday());

/**
 * Builds a finished workout of this week for the list.
 * @param id - The workout's id.
 * @param date - Its date, YYYY-MM-DD.
 * @param name - Its routine's name, or null for an empty workout.
 * @returns The list item.
 */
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

/**
 * Renders Today over a fake API that can start a workout.
 * @param routines - The user's routines.
 * @param opts - `current`, the workout in progress, and `week`, this week's workouts, newest first.
 * @returns What `renderApp` returns.
 */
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
  it("lists one routine per group, most overdue first, and starts a workout from it", async () => {
    const { user, api } = render([
      routine({ id: "a", name: "Legs A", group_id: "rg1", sort_order: 1, last_done: "2026-12-01" }),
      routine({ id: "b", name: "Legs B", group_id: "rg1", sort_order: 2 }),
      routine({ id: "c", name: "Loose", last_done: "2026-11-01" }),
    ]);
    const legs = await screen.findByRole("list", { name: "Legs" });
    expect(within(legs).getAllByRole("listitem")).toHaveLength(1);
    expect(within(legs).getByRole("listitem")).toHaveTextContent("Most overdue · Legs · 1 item · never done");
    // Only the very first row is highlighted.
    const starts = screen.getAllByRole("button", { name: /^Start (Legs|Loose)/ });
    expect(starts.map((b) => b.getAttribute("aria-label"))).toEqual(["Start Legs B", "Start Loose"]);
    expect(screen.getAllByText("Most overdue ·")).toHaveLength(1);
    expect(starts[0].className).toContain("bg-primary");
    expect(starts[1].className).not.toContain("bg-primary");
    await user.click(starts[0]);
    expect(api.called("POST", "/v1/workouts")[0].body).toEqual({ routine_id: "b", date: localToday() });
    // The workout screen. It re-asks the server on arrival, so query afresh rather than hold one node.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Legs B" })).toBeInTheDocument(), { timeout: 3000 });
  });

  it("expands a group's other routines and collapses them again", async () => {
    const { user } = render([
      routine({ id: "a", name: "Legs A", group_id: "rg1", sort_order: 1 }),
      routine({ id: "b", name: "Legs B", group_id: "rg1", sort_order: 2 }),
      routine({ id: "c", name: "Legs C", group_id: "rg1", sort_order: 3 }),
    ]);
    const more = await screen.findByRole("button", { name: "2 more routines in Legs" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Start Legs B" })).not.toBeInTheDocument();
    await user.click(more);
    expect(within(screen.getByRole("list", { name: "Legs" })).getAllByRole("listitem")).toHaveLength(3);
    const less = screen.getByRole("button", { name: "Show less of Legs" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Start Legs C" })).toHaveClass("border");
    await user.click(less);
    expect(screen.queryByRole("button", { name: "Start Legs B" })).not.toBeInTheDocument();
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
      entries: [isoEntry("e1", v, { sets: [loggedSet("v1", [[1, 1]]), loggedSet("v1", [[1, 1]])] }), isoEntry("e2", { ...v, exercise_name: "Lunge", display_name: "Lunge" })],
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
    expect(await screen.findByText(/^2 of 3/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Trained Monday, Wednesday" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Last workout: Pull Day/ })).toHaveAttribute("href", "/history/w2");
    expect(screen.getByRole("link", { name: "New routine" })).toHaveAttribute("href", "/routines/new");
  });
});

describe("Today · week squares", () => {
  /**
   * Reads the state of a square in the week strip.
   * @param i - The day, 0 for Monday.
   * @returns The square's `data-state`.
   */
  const state = (i: number) => screen.getByTitle(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][i]).dataset.state;
  const todayIndex = (new Date().getDay() + 6) % 7;

  it("fills trained days and outlines today until a workout is finished", async () => {
    const other = (todayIndex + 1) % 7;
    render([], { week: [listItem("w1", addDays(monday, other), "Pull Day")] });
    await screen.findByText(/^1 of 3/);
    expect(state(other)).toBe("trained");
    expect(state(todayIndex)).toBe("today");
    expect(state((todayIndex + 2) % 7)).toBe("rest");
  });

  it("fills today once a workout is finished today", async () => {
    render([], { week: [listItem("w1", localToday(), "Pull Day")] });
    await screen.findByText(/^1 of 3/);
    expect(state(todayIndex)).toBe("trained");
  });
});
