import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, groups, superset, variant } from "../../test/libraryFixtures";

const curl = exercise({
  name: "Curl",
  notes: "Elbows in\nSlow down",
  variations: [
    { id: "std", exercise_id: "e-curl", name: "Standing", sort_order: 1, archived: false, notes: null, muscle_groups: null },
    { id: "inc", exercise_id: "e-curl", name: "Incline bench", sort_order: 2, archived: false, notes: null, muscle_groups: null },
  ],
});

const push = exercise({ name: "Pushdown" });
const v314 = variant(curl, { id: "v314", variation_id: "std", sets: 3, reps: 14, target_weight: 2500, used_by: [{ id: "r1", name: "Arms A" }] });
const v410 = variant(curl, { id: "v410", variation_id: "std", sets: 4, reps: 10, target_weight: 3000, used_by: [{ id: "r2", name: "Arms B" }, { id: "r3", name: "Pull" }] });
const vDrop = variant(curl, { id: "vdrop", variation_id: "inc", style: "drop", sets: 1, reps: null, target_weight: null,
  steps: [{ reps: 10, target_weight: 2500 }, { reps: 8, target_weight: 2000 }, { reps: 6, target_weight: 1500 }] });
const vOld = variant(curl, { id: "vold", variation_id: "std", sets: 5, reps: 5, archived: true });
const inSS = variant(curl, { id: "vss", variation_id: "std", sets: 3, reps: 12, target_weight: 3000 });
const ss = superset("s1", [inSS, variant(push, { id: "vp" })]);
const page = {
  exercise: curl,
  variants: [v314, v410, vOld, vDrop, { ...inSS, superset_id: "s1" }],
  supersets: [ss],
  overview: { e1rm_series: [], weekly: [], last_done: null, prs: [] },
  variant_stats: [],
};

function render(routes: Record<string, unknown> = {}) {
  return renderApp({
    path: "/exercises/e-curl",
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises/:id/page": page,
      "PATCH /v1/exercises/:id": curl,
      "PATCH /v1/variations/:id": curl.variations[0],
      "POST /v1/exercises/:id/variations": [201, curl.variations[0]],
      "PUT /v1/exercises/:id/variations/order": [204, null],
      ...routes,
    },
  });
}

describe("Exercise page", () => {
  it("shows the how-to notes as a list and edits them", async () => {
    const { user, api } = render();
    const howTo = await screen.findByRole("region", { name: "How to do it" });
    expect(within(howTo).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Elbows in", "Slow down"]);
    await user.click(within(howTo).getByRole("button", { name: "Edit notes" }));
    const box = within(howTo).getByRole("textbox", { name: /How-to notes/ });
    await user.clear(box);
    await user.click(within(howTo).getByRole("button", { name: "Save notes" }));
    expect(api.called("PATCH", "/v1/exercises/e-curl")[0].body).toEqual({ notes: null });
  });

  it("renames, reorders and adds variations", async () => {
    const { user, api } = render();
    await screen.findByRole("group", { name: "Variation Standing" });
    await user.click(screen.getByRole("button", { name: "Rename Standing" }));
    const input = screen.getByRole("textbox", { name: "New name for Standing" });
    await user.clear(input);
    await user.type(input, "Standing cable{Enter}");
    expect(api.called("PATCH", "/v1/variations/std")[0].body).toEqual({ name: "Standing cable" });

    expect(screen.getByRole("button", { name: "Move Standing up" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move Standing down" }));
    expect(api.called("PUT", "/v1/exercises/e-curl/variations/order")[0].body).toEqual({ ids: ["inc", "std"] });

    await user.click(screen.getByRole("button", { name: /Add variation/ }));
    await user.type(screen.getByRole("textbox", { name: "New variation name" }), "Preacher{Enter}");
    expect(api.called("POST", "/v1/exercises/e-curl/variations")[0].body).toEqual({ name: "Preacher" });
  });

  it("shows a variation name clash from the server", async () => {
    const { user } = render({
      "PATCH /v1/variations/:id": [409, { error: { code: "variation_exists", message: "This exercise already has a variation with this name." } }],
    });
    await screen.findByRole("group", { name: "Variation Standing" });
    await user.click(screen.getByRole("button", { name: "Rename Standing" }));
    await user.type(screen.getByRole("textbox", { name: "New name for Standing" }), "x{Enter}");
    expect(await screen.findByText("This exercise already has a variation with this name.")).toBeInTheDocument();
  });

  it("groups variants by variation, with targets, routines and planned state", async () => {
    render();
    const standing = await screen.findByRole("group", { name: "Variation Standing" });
    const cards = within(standing).getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Standing 3 × 14", "Standing 4 × 10"]);
    expect(within(cards[1]).getByText("Target @ 30")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Arms B, Pull · Planned · no history yet")).toBeInTheDocument();
    const incline = screen.getByRole("group", { name: "Variation Incline bench" });
    const drop = within(incline).getByRole("article", { name: "Incline bench 10 → 8 → 6" });
    expect(within(drop).getByText("Drop set")).toBeInTheDocument();
    expect(within(drop).getByText("Target @ 25 → 20 → 15")).toBeInTheDocument();
    // Supersets: the other members are named.
    expect(screen.getByRole("heading", { name: "In supersets" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Standing 3 × 12" })).toHaveTextContent("with Pushdown");
  });

  it("hides archived variants behind the filter", async () => {
    const { user } = render();
    await screen.findByRole("group", { name: "Variation Standing" });
    expect(screen.queryByRole("article", { name: "Standing 5 × 5" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(screen.getByRole("article", { name: "Standing 5 × 5" })).toHaveTextContent("Archived");
  });

  it("edits a straight and a drop target in place", async () => {
    const { user, api } = render({ "PATCH /v1/variants/:id": v410 });
    await screen.findByRole("group", { name: "Variation Standing" });
    await user.click(screen.getByRole("button", { name: "Edit target for Standing 4 × 10" }));
    const weight = screen.getByRole("textbox", { name: "Target weight" });
    await user.clear(weight);
    await user.type(weight, "32.5");
    await user.click(screen.getByRole("button", { name: "Save target" }));
    expect(api.called("PATCH", "/v1/variants/v410")[0].body).toEqual({ target_weight: 3250 });

    await user.click(screen.getByRole("button", { name: "Edit target for Incline bench 10 → 8 → 6" }));
    const step3 = screen.getByRole("textbox", { name: "Target weight, step 3" });
    await user.clear(step3);
    await user.type(step3, "17.5");
    await user.click(screen.getByRole("button", { name: "Save target" }));
    expect(api.called("PATCH", "/v1/variants/vdrop")[0].body).toEqual({ step_weights: [2500, 2000, 1750] });
  });

  it("adds a rising drop variant and explains an existing scheme", async () => {
    const { user, api } = render({
      "POST /v1/variants": [409, { error: { code: "variant_exists", message: "exists" }, variant: v314 }],
    });
    await user.click(await screen.findByRole("button", { name: "Add a variant to Incline bench" }));
    const form = screen.getByRole("form", { name: "New Incline bench variant" });
    await user.click(within(form).getByRole("radio", { name: "Drop set" }));
    for (const [i, w] of ["20", "25", "30"].entries()) await user.type(within(form).getByRole("textbox", { name: `Weight, step ${i + 1}` }), w);
    await user.click(within(form).getByRole("button", { name: "Add variant" }));
    expect(api.called("POST", "/v1/variants")[0].body).toEqual({
      variation_id: "inc", style: "drop", sets: 1,
      steps: [{ reps: 10, target_weight: 2000 }, { reps: 8, target_weight: 2500 }, { reps: 6, target_weight: 3000 }],
    });
    expect(await within(form).findByText("Incline bench already has this scheme.")).toBeInTheDocument();
  });
});

describe("Variation notes and groups", () => {
  it("shows a variation's own groups and notes and edits them", async () => {
    const own = {
      ...curl,
      variations: [
        { ...curl.variations[0], notes: "Squeeze at the top", muscle_groups: { primary_muscle_group_id: groups[1].id, secondary_muscle_group_ids: [] } },
        curl.variations[1],
      ],
    };
    const { user, api } = render({ "GET /v1/exercises/:id/page": { ...page, exercise: own } });
    const std = await screen.findByRole("group", { name: "Variation Standing" });
    expect(await within(std).findByText(`Muscle groups: ${groups[1].name} (only ${groups[1].name} counts)`)).toBeInTheDocument();
    expect(within(std).getByRole("list", { name: "Notes for Standing" })).toHaveTextContent("Squeeze at the top");
    expect(within(screen.getByRole("group", { name: "Variation Incline bench" })).getByText("Muscle groups: same as the exercise")).toBeInTheDocument();

    await user.click(within(std).getByRole("button", { name: "Notes & groups for Standing" }));
    const dialog = await screen.findByRole("dialog", { name: "Curl · Standing" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Same muscle groups as the exercise" }));
    await user.clear(within(dialog).getByLabelText("Variation notes"));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(api.called("PATCH", "/v1/variations/std")[0].body).toEqual({ notes: null, muscle_groups: null });
  });
});
