import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, gid, groups } from "../../test/libraryFixtures";

const curl = exercise({ name: "Curl", variant_count: 2 });
const press = exercise({ name: "Overhead Press", muscle_group_ids: [gid("Shoulders"), gid("Arms")] });
const squat = exercise({ name: "Squat", muscle_group_ids: [gid("Legs")] });
const oldOne = exercise({ name: "Old Curl", archived: true });

/**
 * Renders the Exercises page over a fake API.
 * @param path - The path to open.
 * @returns What `renderApp` returns.
 */
function render(path = "/exercises") {
  return renderApp({
    path,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises": (req: { query: URLSearchParams }) => ({
        items: req.query.get("include_archived") === "true" ? [curl, oldOne, press, squat] : [curl, press, squat],
      }),
      "POST /v1/exercises": (req: { body: unknown }) => [201, { ...curl, id: "new", name: (req.body as { name: string }).name }],
      "GET /v1/exercises/:id": curl,
    },
  });
}

describe("Exercises", () => {
  it("lists an exercise under each of its groups with counts and meta", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Arms · 2" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Shoulders · 1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Curl\s*2 variants · never done/ })).toHaveAttribute("href", "/exercises/e-curl");
    expect(screen.getAllByRole("link", { name: /Overhead Press/ })).toHaveLength(2);
  });

  it("lists a three-group exercise under all three, naming the others", async () => {
    const pullover = exercise({ name: "Dumbbell Pullover", muscle_group_ids: [gid("Chest"), gid("Back"), gid("Shoulders")] });
    renderApp({ path: "/exercises", routes: { "GET /v1/muscle-groups": { items: groups }, "GET /v1/exercises": { items: [pullover] } } });
    for (const [g, also] of [
      ["Chest", "also Back, Shoulders"],
      ["Back", "also Chest, Shoulders"],
      ["Shoulders", "also Chest, Back"],
    ]) {
      const section = (await screen.findByRole("heading", { name: `${g} · 1` })).closest("section")!;
      expect(within(section).getByRole("link", { name: new RegExp(`Dumbbell Pullover.*${also} · `) })).toBeInTheDocument();
    }
  });

  it("lists an exercise under a variation's extra group too", async () => {
    const dips = exercise({
      name: "Dips",
      muscle_group_ids: [gid("Chest")],
      variations: [
        { id: "d-w", name: "Weighted" },
        { id: "d-b", name: "Bench", extra_muscle_group_ids: [gid("Arms")], effective_muscle_group_ids: [gid("Chest"), gid("Arms")] },
      ],
    });
    const { user } = renderApp({ path: "/exercises", routes: { "GET /v1/muscle-groups": { items: groups }, "GET /v1/exercises": { items: [dips, curl] } } });
    expect(await screen.findByRole("heading", { name: "Arms · 2" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Chest · 1" })).toBeInTheDocument();
    await user.click(within(screen.getByRole("group", { name: "Filter by muscle group" })).getByRole("button", { name: "Arms" }));
    expect(screen.getAllByRole("link", { name: /^Dips/ })).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByRole("searchbox", { name: "Search exercises" }), "bench");
    expect(screen.getAllByRole("link", { name: /^Dips/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /^Curl/ })).not.toBeInTheDocument();
  });

  it("says what is loading once", () => {
    render();
    expect(screen.getByRole("region", { name: "Loading exercises" })).toBeInTheDocument();
  });

  it("filters by any of the exercise's groups, by search and archived", async () => {
    const { user } = render();
    await screen.findByRole("heading", { name: "Arms · 2" });
    await user.click(within(screen.getByRole("group", { name: "Filter by muscle group" })).getByRole("button", { name: "Arms" }));
    expect(screen.getByRole("link", { name: /^Curl/ })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Overhead Press/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Squat/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByRole("searchbox", { name: "Search exercises" }), "squ");
    expect(screen.getAllByRole("link", { name: /done/ })).toHaveLength(1);
    await user.clear(screen.getByRole("searchbox", { name: "Search exercises" }));
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(await screen.findByRole("link", { name: /Old Curl.*Archived/ })).toBeInTheDocument();
  });

  it("creates an exercise with several equal groups and its first variation", async () => {
    const { user, api } = render();
    await screen.findByRole("heading", { name: "Arms · 2" });
    await user.click(screen.getAllByRole("button", { name: "New exercise" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "New exercise" });
    const create = within(dialog).getByRole("button", { name: "Create exercise" });
    expect(create).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Name"), "Dumbbell Pullover");
    expect(within(dialog).getByText("Pick at least one.")).toBeInTheDocument();
    expect(create).toBeDisabled();
    for (const g of ["Chest", "Back", "Shoulders"]) await user.click(within(dialog).getByRole("button", { name: g }));
    expect(within(dialog).getByRole("button", { name: "Back" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText(/Every set counts toward each group you pick/)).toBeInTheDocument();
    expect(within(dialog).queryByText("Primary")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/variation name/i)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Bodyweight" }));
    expect(within(dialog).getByText("Weight added to you")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("How to do it (optional)"), "Slow");
    await user.click(create);
    const [post] = api.called("POST", "/v1/exercises");
    expect(post.body).toEqual({
      name: "Dumbbell Pullover",
      muscle_group_ids: [gid("Chest"), gid("Back"), gid("Shoulders")],
      first_variation: { tracking: "weight_reps", load: "bodyweight", notes: "Slow" },
    });
  });

  it("unpicking every group blocks saving", async () => {
    const { user } = render();
    await screen.findByRole("heading", { name: "Arms · 2" });
    await user.click(screen.getAllByRole("button", { name: "New exercise" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "New exercise" });
    await user.type(within(dialog).getByLabelText("Name"), "Row");
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByRole("button", { name: "Create exercise" })).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByRole("button", { name: "Back" })).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).getByRole("button", { name: "Create exercise" })).toBeDisabled();
    expect(within(dialog).getByText("Pick at least one muscle group.")).toBeInTheDocument();
  });
});

describe("Merge exercises", () => {
  const solo = exercise({ name: "Curl", variations: [{ id: "e-curl-std", name: null }] });
  const hammer = exercise({
    name: "Hammer Curl",
    muscle_group_ids: [gid("Arms"), gid("Back")],
    variations: [
      { id: "h-std", exercise_id: "e-hammer-curl", name: "Dumbbell", sort_order: 1, archived: false, notes: null },
      { id: "h-cab", exercise_id: "e-hammer-curl", name: "Cable", sort_order: 2, archived: false, notes: null },
    ],
  });
  const plank = exercise({ name: "Plank", tracking: "duration", load: "bodyweight", variations: [{ id: "p-std", name: null }] });

  /**
   * Renders the Exercises page with exercises that can be merged.
   * @returns What `renderApp` returns.
   */
  function renderMerge() {
    return renderApp({
      path: "/exercises",
      routes: {
        "GET /v1/muscle-groups": { items: groups },
        "GET /v1/exercises": { items: [solo, hammer, plank, squat] },
        "POST /v1/exercises/merge": (req: { body: unknown }) => [201, { ...solo, id: "merged", name: (req.body as { name: string }).name }],
        "GET /v1/exercises/:id/page": { exercise: solo, variants: [], supersets: [], overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] }, variant_stats: [] },
      },
    });
  }

  /**
   * Starts selecting exercises to merge and ticks some.
   * @param user - The userEvent instance.
   * @param names - The exercises' names.
   */
  async function pick(user: Awaited<ReturnType<typeof renderMerge>>["user"], ...names: string[]) {
    await user.click(await screen.findByRole("button", { name: "Select to merge" }));
    // An exercise is listed under each of its muscle groups; select its first row.
    for (const n of names) await user.click(screen.getAllByRole("checkbox", { name: new RegExp(`^${n}`) })[0]);
  }

  it("names the variations after their sources, warns it can't be undone, then merges", async () => {
    const { user, api } = renderMerge();
    await pick(user, "Curl", "Hammer Curl");
    const bar = screen.getByRole("region", { name: "Merge selection" });
    expect(within(bar).getByText("2 of 3 selected")).toBeInTheDocument();
    await user.click(within(bar).getByRole("button", { name: "Merge 2 exercises" }));

    const dialog = await screen.findByRole("dialog", { name: "Merge 2 exercises" });
    expect(within(dialog).getByLabelText("New exercise name")).toHaveValue("Curl");
    // An unnamed variation takes its source's name; a named one "Source · Variation".
    expect(within(dialog).getByRole("textbox", { name: "Name for Curl" })).toHaveValue("Curl");
    expect(within(dialog).getByText("From Curl (unnamed)")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Name for Hammer Curl · Dumbbell" })).toHaveValue("Hammer Curl · Dumbbell");
    expect(within(dialog).getByRole("textbox", { name: "Name for Hammer Curl · Cable" })).toHaveValue("Hammer Curl · Cable");
    const notes = within(dialog).getByRole("list", { name: "What happens" });
    expect(notes).toHaveTextContent("Curl's only variation had no name, so it takes the exercise's name.");
    expect(notes).toHaveTextContent("Hammer Curl also counted toward Back. That's added to its variations as an extra");
    expect(within(dialog).queryByLabelText("How-to notes")).not.toBeInTheDocument();

    // Duplicate names block Continue.
    const cable = within(dialog).getByRole("textbox", { name: "Name for Hammer Curl · Cable" });
    await user.clear(cable);
    await user.type(cable, "curl");
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.clear(cable);
    await user.type(cable, "Cable hammer");
    await user.click(screen.getByRole("button", { name: "Move Cable hammer" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    await user.clear(within(dialog).getByLabelText("New exercise name"));
    await user.type(within(dialog).getByLabelText("New exercise name"), "Curls");
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));

    const confirm = await screen.findByRole("alertdialog", { name: "Merge into Curls?" });
    expect(within(confirm).getByText("This can't be undone.")).toBeInTheDocument();
    expect(api.called("POST", "/v1/exercises/merge")).toHaveLength(0);
    await user.click(within(confirm).getByRole("button", { name: "Merge exercises" }));

    expect(api.called("POST", "/v1/exercises/merge")[0].body).toEqual({
      name: "Curls",
      muscle_group_ids: [gid("Arms")],
      sources: ["e-curl", "e-hammer-curl"],
      variations: [
        { variation_id: "e-curl-std", name: "Curl" },
        { variation_id: "h-cab", name: "Cable hammer" },
        { variation_id: "h-std", name: "Hammer Curl · Dumbbell" },
      ],
    });
  });

  it("allows at most three, and merges different tracking and load types", async () => {
    const { user, api } = renderMerge();
    await pick(user, "Curl", "Plank", "Squat");
    for (const box of screen.getAllByRole("checkbox", { name: /^Hammer Curl/ })) expect(box).toBeDisabled();
    await user.click(screen.getAllByRole("checkbox", { name: /^Squat/ })[0]);
    await user.click(screen.getByRole("button", { name: "Merge 2 exercises" }));
    const dialog = await screen.findByRole("dialog", { name: "Merge 2 exercises" });
    expect(within(dialog).queryByText(/track different things|different load types/)).not.toBeInTheDocument();
    expect(within(dialog).getByText("Tracking, load and notes stay on each variation, so the sources don't have to match.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Merge exercises" }));
    expect(api.called("POST", "/v1/exercises/merge")[0].body).toMatchObject({
      variations: [
        { variation_id: "e-curl-std", name: "Curl" },
        { variation_id: "p-std", name: "Plank" },
      ],
    });
  });
});
