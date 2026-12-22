import { screen, waitFor, within } from "@testing-library/react";
import { exercise, exercisePage, groups } from "../../test/libraryFixtures";
import { renderApp } from "../../test/renderApp";
import type { FakeRequest } from "../../test/fakeApi";

const results = {
  exercises: [
    {
      id: "e-curl",
      name: "Curl",
      archived: false,
      matched_variations: [{ id: "inc", name: "Incline bench", archived: true }],
    },
  ],
  routines: [{ id: "r1", name: "Arms A", group_name: "Arms", matched_in: "Curl · Incline bench" }],
  workouts: [{ id: "w1", routine_name: null, date: "2026-11-25", matched_in: null }],
  workout_total: 1,
};
const empty = { exercises: [], routines: [], workouts: [], workout_total: 0 };

/**
 * Renders the Search page over a fake API.
 * @param path - The path to open, with any query.
 * @param handler - The search results, or a function that makes them.
 * @returns What `renderApp` returns.
 */
const render = (path: string, handler: unknown = results) =>
  renderApp({ path, routes: { "GET /v1/search": handler } });

/**
 * Finds the search box.
 * @returns The box.
 */
const box = () => screen.getByRole("searchbox");

describe("Search page", () => {
  it("shows exercises with their variations, routines and workouts", async () => {
    const { api } = render("/search?q=incline");
    const exercises = await screen.findByRole("region", { name: "Exercises (1)" });
    expect(within(exercises).getByRole("link", { name: "Curl" })).toHaveAttribute("href", "/exercises/e-curl");
    const variations = within(exercises).getByRole("list", { name: "Variations of Curl" });
    const variation = within(variations).getByRole("link", { name: /Incline bench/ });
    expect(variation).toHaveAttribute("href", "/exercises/e-curl?variation=inc");
    expect(variation).toHaveTextContent("Archived");

    const routine = within(screen.getByRole("region", { name: "Routines (1)" })).getByRole("link");
    expect(routine).toHaveAttribute("href", "/routines/r1");
    expect(routine).toHaveTextContent("Includes Curl · Incline bench");

    const workout = within(screen.getByRole("region", { name: "Workouts (1)" })).getByRole("link");
    expect(workout).toHaveAttribute("href", "/history/w1");
    expect(workout).toHaveTextContent("Empty workout");
    expect(workout).toHaveTextContent("Wednesday, Nov 25, 2026");
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(box()).toHaveValue("incline");
    expect(api.called("GET", "/v1/search")[0].query.get("q")).toBe("incline");
  });

  it("searches once typing rests, and searches nothing while empty", async () => {
    const { user, api } = render("/search");
    expect(box()).toHaveAttribute("maxlength", "100");
    await user.type(box(), "curl");
    await screen.findByRole("region", { name: "Exercises (1)" });
    expect(api.called("GET", "/v1/search").map((c) => c.query.get("q"))).toEqual(["curl"]);

    await user.clear(box());
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercises (1)" })).not.toBeInTheDocument());
  });

  it("follows the URL when the Search link clears it", async () => {
    const { user } = render("/search?q=curl");
    await screen.findByRole("region", { name: "Exercises (1)" });
    await user.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Search" }));
    await waitFor(() => expect(box()).toHaveValue(""));
  });

  it("explains matching and lists the shortcuts in a pop-over", async () => {
    const { user } = render("/search");
    expect(screen.getByText(/Every word must match/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    const popover = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(popover).toHaveTextContent("Search/");
    expect(popover).toHaveTextContent("SettingsCtrl,");
  });

  it("says when nothing matches", async () => {
    render("/search?q=zzz", empty);
    expect(await screen.findByText("Nothing matches “zzz”.")).toBeInTheDocument();
  });

  it("shows an error with a retry", async () => {
    let fail = true;
    const { user } = render("/search?q=curl", () =>
      fail ? [500, { error: { code: "internal", message: "Boom." } }] : results,
    );
    const retry = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    await user.click(retry);
    expect(await screen.findByRole("region", { name: "Exercises (1)" })).toBeInTheDocument();
  });

  it("loads more workouts from the offset", async () => {
    /**
     * Builds a workout result.
     * @param n - A number for its id and routine name.
     * @returns The result.
     */
    const workout = (n: number) => ({ id: `w${n}`, routine_name: `Day ${n}`, date: "2026-11-25", matched_in: null });
    const { user, api } = render("/search?q=day", (req: FakeRequest) => {
      const offset = Number(req.query.get("workouts_offset"));
      const count = offset === 0 ? 20 : 1;
      return { ...empty, workouts: Array.from({ length: count }, (_, i) => workout(offset + i)), workout_total: 21 };
    });
    const section = await screen.findByRole("region", { name: "Workouts (21)" });
    expect(within(section).getAllByRole("link")).toHaveLength(20);
    await user.click(within(section).getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(within(section).getAllByRole("link")).toHaveLength(21));
    expect(api.called("GET", "/v1/search").map((c) => c.query.get("workouts_offset"))).toEqual(["0", "20"]);
    expect(within(section).queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("opens a variation result: the exercise page shows and focuses it", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const variation = { exercise_id: "e-curl", notes: null };
    const curl = exercise({
      name: "Curl",
      variations: [
        { ...variation, id: "std", name: "Standing", sort_order: 1, archived: false },
        { ...variation, id: "inc", name: "Incline bench", sort_order: 2, archived: true },
      ],
    });
    const { user } = renderApp({
      path: "/search?q=incline",
      routes: {
        "GET /v1/search": results,
        "GET /v1/muscle-groups": { items: groups },
        "GET /v1/exercises/:id/page": exercisePage({
          exercise: curl,
          variants: [],
          supersets: [],
          overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] },
          variant_stats: [],
        }),
      },
    });
    const variations = await screen.findByRole("list", { name: "Variations of Curl" });
    await user.click(within(variations).getByRole("link", { name: /Incline bench/ }));
    const group = await screen.findByRole("group", { name: "Variation Incline bench" });
    await waitFor(() => expect(group).toHaveFocus());
    expect(scroll).toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "Show archived" })).toBeChecked();
  });
});
