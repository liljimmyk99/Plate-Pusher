import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, groups, routine, routineGroup, superset, variant } from "../../test/libraryFixtures";
import { workout } from "../../test/workoutFixtures";
import { localToday } from "@/lib/dates";

const legs = routineGroup("rg1", "Legs", 1);
const back = routineGroup("rg2", "Back", 2);
const squat = exercise({ name: "Squat" });
const curl = exercise({ name: "Curl" });
const vSquat = variant(squat, { id: "vs", sets: 4, reps: 6, target_weight: 20500, used_by: [{ id: "ra", name: "Legs A" }, { id: "rb", name: "Legs B" }] });
const vCurl = variant(curl, { id: "vc", sets: 3, reps: 12, target_weight: 3000 });
const ss = superset("s1", [vCurl, variant(exercise({ name: "Pushdown" }), { id: "vp" })]);
const legsA = routine({ id: "ra", name: "Legs A", group_id: "rg1", item_count: 2, suggested: true });
const legsB = routine({ id: "rb", name: "Legs B", group_id: "rg1", sort_order: 2 });
const loose = routine({ id: "rl", name: "Loose", group_id: null });
const legsADetail = { ...legsA, items: [{ id: "i1", position: 1, variant: vSquat, superset: null }, { id: "i2", position: 2, variant: null, superset: ss }] };

/**
 * Renders the app over a fake API with three routines, two groups and two exercises.
 * @param path - The path to open.
 * @param routes - Extra or replacement routes.
 * @returns What `renderApp` returns.
 */
function render(path: string, routes: Record<string, unknown> = {}) {
  return renderApp({
    path,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/routine-groups": { items: [legs, back] },
      "GET /v1/routines": { items: [legsA, legsB, loose] },
      "GET /v1/routines/:id": legsADetail,
      "GET /v1/exercises": { items: [squat, curl] },
      "GET /v1/variants": { items: [vSquat] },
      "GET /v1/supersets": { items: [] },
      ...routes,
    },
  });
}

describe("Routines list", () => {
  it("lists routines by group, then No group, with empty groups inviting a routine", async () => {
    render("/routines");
    const legsSection = await screen.findByRole("region", { name: "Legs" });
    expect(within(legsSection).getByRole("heading", { name: "Legs · 2" })).toBeInTheDocument();
    expect(within(legsSection).getAllByRole("button", { pressed: false }).map((b) => b.textContent)).toEqual([
      expect.stringContaining("Legs A2 items · never doneCreated"),
      expect.stringContaining("Legs B"),
    ]);
    expect(within(legsSection).getByRole("link", { name: "Add a Legs routine" })).toHaveAttribute("href", "/routines/new?group=rg1");
    const backSection = screen.getByRole("region", { name: "Back" });
    expect(within(backSection).getByRole("link", { name: "Create a routine in Back" })).toHaveAttribute("href", "/routines/new?group=rg2");
    expect(screen.getByRole("region", { name: "No group" })).toHaveTextContent("Loose");
  });

  it("shows the selected routine beside the list", async () => {
    const { user } = render("/routines");
    await user.click(await screen.findByRole("button", { name: /^Legs A/ }));
    const panel = await screen.findByRole("complementary", { name: "Selected routine" });
    expect(within(panel).getByText("4 × 6 @ 205")).toBeInTheDocument();
    expect(within(panel).getByText("Curl + Pushdown")).toBeInTheDocument();
    expect(within(panel).getByText("Suggested")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/routines/ra");
  });

  it("starts the selected routine and opens the workout", async () => {
    let current: ReturnType<typeof workout> | null = null;
    const { user, api } = render("/routines?selected=ra", {
      "GET /v1/workouts/current": () => ({ workout: current }),
      "POST /v1/workouts": () => [201, (current = workout({ entries: [] }))],
    });
    await user.click(await screen.findByRole("button", { name: "Start workout" }));
    expect(api.called("POST", "/v1/workouts")[0].body).toEqual({ routine_id: "ra", date: localToday() });
    expect(await screen.findByText("No exercises yet")).toBeInTheDocument();
  });

  it("can't start a routine while a workout is in progress", async () => {
    render("/routines?selected=ra", { "GET /v1/workouts/current": { workout: workout({ entries: [] }) } });
    const button = await screen.findByRole("button", { name: "Start workout" });
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute("title", "Finish or discard the workout in progress first");
  });

  it("deleting a group says its routines move to No group", async () => {
    const { user, api } = render("/routines", { "DELETE /v1/routine-groups/:id": [204, null] });
    await user.click(await screen.findByRole("button", { name: "Legs group actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete group" }));
    expect(await screen.findByText("Its routines move to No group. No routine is deleted.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete group" }));
    expect(api.called("DELETE", "/v1/routine-groups/rg1")).toHaveLength(1);
  });

  it("reorders groups and routines", async () => {
    const { user, api } = render("/routines", { "PUT /v1/routine-groups/order": [204, null], "PUT /v1/routines/order": [204, null] });
    await user.click(await screen.findByRole("button", { name: "Legs group actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
    expect(api.called("PUT", "/v1/routine-groups/order")[0].body).toEqual({ ids: ["rg2", "rg1"] });
    await user.click(screen.getByRole("button", { name: "Actions for Legs B" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    expect(api.called("PUT", "/v1/routines/order")[0].body).toEqual({ group_id: "rg1", ids: ["rb", "ra"] });
  });
});

describe("Routine editor", () => {
  it("a new routine from a group's + Add is prefilled, and Save waits for an item", async () => {
    const created = { ...legsADetail, id: "rc", name: "Legs C" };
    const { user, api } = render("/routines/new?group=rg1", { "POST /v1/routines": [201, created] });
    const form = await screen.findByRole("form", { name: "New routine" });
    expect(within(form).getByLabelText("Routine name")).toHaveValue("Legs C");
    const save = within(form).getByRole("button", { name: "Save routine" });
    expect(save).toBeDisabled();
    expect(within(form).getByText("No exercises yet")).toBeInTheDocument();

    await user.click(within(form).getByRole("button", { name: "Add exercise" }));
    await user.click(await screen.findByRole("button", { name: /^Squat/ }));
    await user.click(screen.getByRole("button", { name: "Add Squat · 4 × 6" }));
    expect(await within(form).findByRole("article", { name: "1. Squat" })).toHaveTextContent("4 × 6 @ 205");
    expect(within(form).getByText("Shared target · also in Legs A, Legs B")).toBeInTheDocument();
    expect(save).toBeEnabled();
    await user.clear(within(form).getByLabelText("Routine name"));
    expect(save).toBeDisabled();
    await user.type(within(form).getByLabelText("Routine name"), "Legs C");
    await user.click(save);
    expect(api.called("POST", "/v1/routines")[0].body).toEqual({ name: "Legs C", group_id: "rg1", items: [{ variant_id: "vs" }] });
  });

  it("on a wide screen, adds an exercise from the library panel, and cancelling adds nothing", async () => {
    const narrow = window.matchMedia;
    window.matchMedia = (query: string) => ({ ...narrow(query), matches: query === "(min-width: 1024px)" });
    try {
      const { user } = render("/routines/ra", { "GET /v1/exercises/:id": squat });
      const panel = await screen.findByRole("complementary", { name: "Exercise library" });
      await user.click(await within(panel).findByRole("button", { name: /^Squat/ }));
      await screen.findByRole("dialog", { name: "Add to routine" });
      await user.keyboard("{Escape}");
      expect(screen.getAllByRole("article")).toHaveLength(2);

      await user.click(within(panel).getByRole("button", { name: /^Squat/ }));
      await user.click(await screen.findByRole("button", { name: "Add Squat · 4 × 6" }));
      expect(await screen.findByRole("article", { name: "3. Squat" })).toBeInTheDocument();
    } finally {
      window.matchMedia = narrow;
    }
  });

  it("in the library panel, an exercise with several variations opens to pick one, which isn't asked again", async () => {
    const press = exercise({ name: "Press", variations: [{ id: "p1", name: "Barbell" }, { id: "p2", name: "Seated" }] });
    const narrow = window.matchMedia;
    window.matchMedia = (query: string) => ({ ...narrow(query), matches: query === "(min-width: 1024px)" });
    try {
      const { user } = render("/routines/ra", {
        "GET /v1/exercises": { items: [press] },
        "GET /v1/exercises/:id": press,
        "GET /v1/variants": { items: [variant(press, { id: "v1", variation_id: "p1", sets: 5, reps: 5 }), variant(press, { id: "v2", variation_id: "p2", display_name: "Press · Seated", sets: 3, reps: 8 })] },
      });
      const panel = await screen.findByRole("complementary", { name: "Exercise library" });
      const row = await within(panel).findByRole("button", { name: /^Press/ });
      expect(row).toHaveAttribute("aria-expanded", "false");
      await user.click(row);
      expect(row).toHaveAttribute("aria-expanded", "true");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      await user.click(within(panel).getByRole("button", { name: "Seated" }));
      const dialog = await screen.findByRole("dialog", { name: "Add to routine" });
      expect(await within(dialog).findByText("Press · Seated")).toBeInTheDocument();
      expect(within(dialog).queryByText(/Which variation/)).not.toBeInTheDocument();
      await user.click(await within(dialog).findByRole("button", { name: "Add Press · Seated · 3 × 8" }));
      expect(await screen.findByRole("article", { name: "3. Press · Seated" })).toBeInTheDocument();
    } finally {
      window.matchMedia = narrow;
    }
  });

  it("edits an existing routine: rename and reorder", async () => {
    const { user, api } = render("/routines/ra", {
      "PATCH /v1/routines/:id": legsADetail,
      "PUT /v1/routines/:id/items": legsADetail,
    });
    const form = await screen.findByRole("form", { name: "Edit routine" });
    expect(within(form).getByRole("article", { name: "2. Curl + Pushdown" })).toHaveTextContent("A");
    // Shared note leaves out this routine.
    expect(within(form).getByText("Shared target · also in Legs B")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move Squat" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
    const nameBox = within(form).getByLabelText("Routine name");
    await user.clear(nameBox);
    await user.type(nameBox, "Legs A · Heavy");
    await user.click(within(form).getByRole("button", { name: "Save routine" }));
    expect(api.called("PATCH", "/v1/routines/ra")[0].body).toMatchObject({ name: "Legs A · Heavy" });
    expect(api.called("PUT", "/v1/routines/ra/items")[0].body).toEqual({ items: [{ superset_id: "s1" }, { variant_id: "vs" }] });
  });

  it("saving only a rename leaves the items alone", async () => {
    const { user, api } = render("/routines/ra", { "PATCH /v1/routines/:id": legsADetail });
    const form = await screen.findByRole("form", { name: "Edit routine" });
    await user.type(within(form).getByLabelText("Routine name"), "!");
    await user.click(within(form).getByRole("button", { name: "Save routine" }));
    expect(api.called("PATCH", "/v1/routines/ra")).toHaveLength(1);
    expect(api.called("PUT", "/v1/routines/ra/items")).toHaveLength(0);
  });

  it("edits a shared target from a routine", async () => {
    const { user, api } = render("/routines/ra", { "PATCH /v1/variants/:id": { ...vSquat, target_weight: 21000 } });
    const form = await screen.findByRole("form", { name: "Edit routine" });
    await user.click(within(form).getByRole("button", { name: /Edit target for Squat/ }));
    // Forms can't nest: in a browser a nested form's save never reached the API.
    expect(form.querySelector("form")).toBeNull();
    const w = within(form).getByRole("textbox", { name: "Target weight" });
    await user.clear(w);
    await user.type(w, "210");
    await user.click(within(form).getByRole("button", { name: "Save target" }));
    expect(api.called("PATCH", "/v1/variants/vs")[0].body).toEqual({ target_weight: 21000 });
    await waitFor(() => expect(within(form).getByRole("article", { name: "1. Squat" })).toHaveTextContent("4 × 6 @ 210"));
  });
});
