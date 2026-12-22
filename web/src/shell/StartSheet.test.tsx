import { screen, waitFor, within } from "@testing-library/react";
import { addDays, localToday } from "@/lib/dates";
import { routine, routineGroup } from "../test/libraryFixtures";
import { renderApp } from "../test/renderApp";
import { workout } from "../test/workoutFixtures";

const desktop = window.matchMedia;
beforeEach(() => {
  window.matchMedia = (query: string) =>
    ({ matches: query === "(max-width: 767px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
});
afterEach(() => {
  window.matchMedia = desktop;
});

/**
 * Renders History over a fake API that can start a workout.
 * @param routines - The user's routines.
 * @param routinesHandler - Answers the routines request instead, if given.
 * @returns What `renderApp` returns.
 */
function render(routines: ReturnType<typeof routine>[], routinesHandler?: () => unknown) {
  const state = { current: null as ReturnType<typeof workout> | null };
  return renderApp({
    path: "/history",
    routes: {
      "GET /v1/routines": routinesHandler ?? { items: routines },
      "GET /v1/routine-groups": { items: [routineGroup("rg1", "Legs")] },
      "GET /v1/workouts/current": () => ({ workout: state.current }),
      "GET /v1/workouts": { items: [], weeks: [], next_cursor: null },
      "POST /v1/workouts": (req: { body: { routine_id?: string } }) => {
        state.current = workout({ id: "new", routine_name: req.body.routine_id ? "Legs A" : null, entries: [] });
        return [201, state.current];
      },
    },
  });
}

/**
 * Finds the main navigation, even behind an open sheet.
 * @returns The tab bar.
 */
const nav = () => screen.getByRole("navigation", { name: "Main", hidden: true });

/**
 * Finds the tab bar's Start button, even behind an open sheet.
 * @returns The button.
 */
const startTab = () => within(nav()).getByRole("button", { name: "Start", hidden: true });

/**
 * Waits for the Start a workout sheet to open.
 * @returns The sheet.
 */
const sheet = () => screen.findByRole("dialog", { name: "Start a workout" });

describe("the Start sheet", () => {
  const routines = [
    routine({ id: "a", name: "Legs A", group_id: "rg1", last_done: addDays(localToday(), -3) }),
    routine({ id: "b", name: "Loose" }),
  ];

  it("opens from the Start tab with the grouped list", async () => {
    const { user } = render(routines);
    await user.click(await within(nav()).findByRole("button", { name: "Start" }));
    const dialog = await sheet();
    expect((await within(dialog).findAllByRole("listitem"))[0]).toHaveTextContent("Most overdue · No group · never done");
    expect(within(dialog).getByText("Legs · last done 3 days ago")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Start Empty Workout" })).toBeInTheDocument();
  });

  it("starts a routine and opens the workout", async () => {
    const { user, api } = render(routines);
    await user.click(await within(nav()).findByRole("button", { name: "Start" }));
    await user.click(await within(await sheet()).findByRole("button", { name: "Start Legs A" }));
    expect(api.called("POST", "/v1/workouts")[0].body).toEqual({ routine_id: "a", date: localToday() });
    await waitFor(() => expect(screen.getByRole("heading", { name: "Legs A" })).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.queryByRole("dialog", { name: "Start a workout" })).not.toBeInTheDocument();
  });

  it("starts an empty workout", async () => {
    const { user, api } = render(routines);
    await user.click(await within(nav()).findByRole("button", { name: "Start" }));
    await user.click(within(await sheet()).getByRole("button", { name: "Start Empty Workout" }));
    expect(api.called("POST", "/v1/workouts")[0].body).toEqual({ date: localToday() });
    await waitFor(() => expect(screen.getByText("No exercises yet")).toBeInTheDocument(), { timeout: 3000 });
  });

  it("closes without starting, with Esc or Close, and returns focus to Start", async () => {
    const { user, api } = render(routines);
    await user.click(await within(nav()).findByRole("button", { name: "Start" }));
    await sheet();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(startTab()).toHaveFocus();

    await user.click(startTab());
    await user.click(within(await sheet()).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(startTab()).toHaveFocus();
    expect(api.called("POST", "/v1/workouts")).toHaveLength(0);
  });

  it("says when there are no routines, and links to a new one", async () => {
    const { user } = render([]);
    await user.click(await within(nav()).findByRole("button", { name: "Start" }));
    const dialog = await sheet();
    expect(await within(dialog).findByText(/No routines yet/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "New routine" })).toHaveAttribute("href", "/routines/new");
  });

  it("shows a load error with a retry", async () => {
    let fail = true;
    const { user } = render([], () => (fail ? [500, { error: { code: "internal", message: "Server down" } }] : { items: routines }));
    await user.click(await within(nav()).findByRole("button", { name: "Start" }));
    const dialog = await sheet();
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    fail = false;
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByRole("button", { name: "Start Legs A" })).toBeInTheDocument();
  });
});
