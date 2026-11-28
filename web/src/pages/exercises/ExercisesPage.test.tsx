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
