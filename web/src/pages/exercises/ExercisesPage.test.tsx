import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, gid, groups } from "../../test/libraryFixtures";

const curl = exercise({ name: "Curl", variant_count: 2 });
const press = exercise({ name: "Overhead Press", primary_muscle_group_id: gid("Shoulders"), secondary_muscle_group_ids: [gid("Arms")] });
const squat = exercise({ name: "Squat", primary_muscle_group_id: gid("Legs") });
const oldOne = exercise({ name: "Old Curl", archived: true });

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
  it("groups by primary muscle group with counts and meta", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Arms · 1" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Shoulders · 1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Curl.*1 variation · 2 variants · never done/ })).toHaveAttribute("href", "/exercises/e-curl");
  });

  it("filters by muscle group including secondary groups, by search and archived", async () => {
    const { user } = render();
    await screen.findByRole("heading", { name: "Arms · 1" });
    await user.click(within(screen.getByRole("group", { name: "Filter by muscle group" })).getByRole("button", { name: "Arms" }));
    expect(screen.getByRole("link", { name: /^Curl/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Overhead Press/ })).toBeInTheDocument(); // secondary match
    expect(screen.queryByRole("link", { name: /Squat/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByRole("searchbox", { name: "Search exercises" }), "squ");
    expect(screen.getAllByRole("link", { name: /variation/ })).toHaveLength(1);
    await user.clear(screen.getByRole("searchbox", { name: "Search exercises" }));
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(await screen.findByRole("link", { name: /Old Curl.*Archived/ })).toBeInTheDocument();
  });

  it("creates an exercise with a primary and a secondary group", async () => {
    const { user, api } = render();
    await screen.findByRole("heading", { name: "Arms · 1" });
    await user.click(screen.getAllByRole("button", { name: "New exercise" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "New exercise" });
    const create = within(dialog).getByRole("button", { name: "Create exercise" });
    expect(create).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Name"), "Hammer Curl");
    await user.click(within(dialog).getByRole("button", { name: "Arms" }));
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByRole("button", { name: "Arms" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(dialog).getByRole("radio", { name: "Bodyweight" }));
    expect(within(dialog).getByText("Weight added to you")).toBeInTheDocument();
    await user.click(create);
    const [post] = api.called("POST", "/v1/exercises");
    expect(post.body).toMatchObject({
      name: "Hammer Curl",
      primary_muscle_group_id: gid("Arms"),
      secondary_muscle_group_ids: [gid("Back")],
      tracking: "weight_reps",
      load: "bodyweight",
    });
  });

  it("removing the primary promotes the next group", async () => {
    const { user } = render();
    await screen.findByRole("heading", { name: "Arms · 1" });
    await user.click(screen.getAllByRole("button", { name: "New exercise" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "New exercise" });
    await user.click(within(dialog).getByRole("button", { name: "Arms" }));
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    await user.click(within(dialog).getByRole("button", { name: "Arms" }));
    expect(within(dialog).queryByLabelText("Primary")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Back" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Merge exercises", () => {
  const hammer = exercise({
    name: "Hammer Curl",
    primary_muscle_group_id: gid("Back"),
    variations: [
      { id: "h-std", exercise_id: "e-hammer-curl", name: "Standard", sort_order: 1, archived: false, notes: null, muscle_groups: null },
      { id: "h-cab", exercise_id: "e-hammer-curl", name: "Cable", sort_order: 2, archived: false, notes: null, muscle_groups: null },
    ],
  });
  const plank = exercise({ name: "Plank", tracking: "duration" });

  function renderMerge() {
    return renderApp({
      path: "/exercises",
      routes: {
        "GET /v1/muscle-groups": { items: groups },
        "GET /v1/exercises": { items: [curl, hammer, plank, squat] },
        "POST /v1/exercises/merge": (req: { body: unknown }) => [201, { ...curl, id: "merged", name: (req.body as { name: string }).name }],
        "GET /v1/exercises/:id/page": { exercise: curl, variants: [], supersets: [], overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] }, variant_stats: [] },
      },
    });
  }

  async function pick(user: Awaited<ReturnType<typeof renderMerge>>["user"], ...names: string[]) {
    await user.click(await screen.findByRole("button", { name: "Select to merge" }));
    for (const n of names) await user.click(screen.getByRole("checkbox", { name: new RegExp(`^${n}`) }));
  }

  it("names the variations after their sources, warns it can't be undone, then merges", async () => {
    const { user, api } = renderMerge();
    await pick(user, "Curl", "Hammer Curl");
    const bar = screen.getByRole("region", { name: "Merge selection" });
    expect(within(bar).getByText("2 of 3 selected")).toBeInTheDocument();
    await user.click(within(bar).getByRole("button", { name: "Merge 2 exercises" }));

    const dialog = await screen.findByRole("dialog", { name: "Merge 2 exercises" });
    expect(within(dialog).getByLabelText("New exercise name")).toHaveValue("Curl");
    expect(within(dialog).getByRole("textbox", { name: "Name for Curl · Standard" })).toHaveValue("Curl");
    expect(within(dialog).getByRole("textbox", { name: "Name for Hammer Curl · Standard" })).toHaveValue("Hammer Curl");
    expect(within(dialog).getByRole("textbox", { name: "Name for Hammer Curl · Cable" })).toHaveValue("Hammer Curl · Cable");

    // Duplicate names block Continue.
    const cable = within(dialog).getByRole("textbox", { name: "Name for Hammer Curl · Cable" });
    await user.clear(cable);
    await user.type(cable, "curl");
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.clear(cable);
    await user.type(cable, "Cable hammer");
    await user.click(within(dialog).getByRole("button", { name: "Move Cable hammer up" }));
    await user.clear(within(dialog).getByLabelText("New exercise name"));
    await user.type(within(dialog).getByLabelText("New exercise name"), "Curls");
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));

    const confirm = await screen.findByRole("alertdialog", { name: "Merge into Curls?" });
    expect(within(confirm).getByText("This can't be undone.")).toBeInTheDocument();
    expect(api.called("POST", "/v1/exercises/merge")).toHaveLength(0);
    await user.click(within(confirm).getByRole("button", { name: "Merge exercises" }));

    expect(api.called("POST", "/v1/exercises/merge")[0].body).toEqual({
      name: "Curls",
      primary_muscle_group_id: gid("Arms"),
      secondary_muscle_group_ids: [],
      sources: ["e-curl", "e-hammer-curl"],
      variations: [
        { variation_id: "e-curl-std", name: "Curl" },
        { variation_id: "h-cab", name: "Cable hammer" },
        { variation_id: "h-std", name: "Hammer Curl" },
      ],
    });
  });

  it("allows at most three and refuses different tracking types", async () => {
    const { user } = renderMerge();
    await pick(user, "Curl", "Plank", "Squat");
    expect(screen.getByRole("checkbox", { name: /^Hammer Curl/ })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /^Squat/ }));
    await user.click(screen.getByRole("button", { name: "Merge 2 exercises" }));
    const dialog = await screen.findByRole("dialog", { name: "Merge 2 exercises" });
    expect(within(dialog).getByText(/track different things/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
  });
});
