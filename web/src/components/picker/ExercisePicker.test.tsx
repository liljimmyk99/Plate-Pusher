import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, gid, groups, variant } from "../../test/libraryFixtures";
import { AddExerciseDialog } from "./AddExerciseDialog";
import type { PickResult } from "./pick";

const curl = exercise({
  name: "Curl",
  variations: [
    { id: "std", exercise_id: "e-curl", name: "Standing", sort_order: 1, archived: false, notes: null },
    { id: "inc", exercise_id: "e-curl", name: "Incline bench", sort_order: 2, archived: false, notes: null },
  ],
});
const s314 = variant(curl, { id: "s314", variation_id: "std", sets: 3, reps: 14, target_weight: 2500, used_by: [{ id: "r1", name: "Arms A" }] });
const i48 = variant(curl, { id: "i48", variation_id: "inc", sets: 4, reps: 8, target_weight: 2500, used_by: [{ id: "r2", name: "Pull" }] });
const squat = exercise({ name: "Squat", muscle_group_ids: [gid("Legs")] });

/**
 * Renders the open Add exercise dialog over a fake API.
 * @param target - What the exercise is being added to.
 * @param routes - Extra or replacement routes.
 * @returns What `renderApp` returns, plus `picked`, the picks made so far.
 */
function render(target: "routine" | "superset", routes: Record<string, unknown> = {}) {
  const picked: PickResult[] = [];
  const r = renderApp({
    ui: <AddExerciseDialog open onOpenChange={() => {}} target={target} onPicked={(p) => picked.push(p)} />,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises": { items: [curl, squat] },
      "GET /v1/variants": { items: [s314, i48] },
      ...routes,
    },
  });
  return { ...r, picked };
}

/**
 * Picks Curl in the dialog, which has more than one variation.
 * @param user - The userEvent instance.
 * @returns The variation choices.
 */
async function chooseCurl(user: ReturnType<typeof render>["user"]) {
  await user.click(await screen.findByRole("button", { name: /^Curl/ }));
  return screen.findByRole("radiogroup", { name: "1 · Which variation?" });
}

describe("variation-then-scheme picker", () => {
  it("picking an existing scheme reuses its variant", async () => {
    const { user, api, picked } = render("routine");
    await chooseCurl(user);
    await user.click(screen.getByRole("radio", { name: "Incline bench" }));
    const schemes = screen.getByRole("radiogroup", { name: "2 · Sets & reps for Incline bench" });
    expect(within(schemes).getByRole("radio", { name: /4 × 8 @ 25.*in Pull/ })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("button", { name: "Add Curl · Incline bench · 4 × 8" }));
    expect(picked).toEqual([{ kind: "variant", variant: i48 }]);
    expect(api.called("POST", "/v1/variants")).toHaveLength(0);
  });

  it("a new scheme creates the variant, and an existing one is reused on 409", async () => {
    const created = variant(curl, { id: "new", variation_id: "std", sets: 4, reps: 10 });
    const { user, api, picked } = render("routine", { "POST /v1/variants": [201, created] });
    await chooseCurl(user);
    await user.click(screen.getByRole("radio", { name: "New scheme" }));
    await user.clear(screen.getByRole("textbox", { name: "Sets" }));
    await user.type(screen.getByRole("textbox", { name: "Sets" }), "4");
    await user.type(screen.getByRole("textbox", { name: "Target lb" }), "30");
    await user.click(screen.getByRole("button", { name: "Add Curl · Standing · new scheme" }));
    expect(api.called("POST", "/v1/variants")[0].body).toEqual({ variation_id: "std", style: "straight", sets: 4, reps: 10, target_weight: 3000 });
    expect(picked).toEqual([{ kind: "variant", variant: created }]);
  });

  it("falls back to the existing variant when the scheme already exists", async () => {
    const { user, picked } = render("routine", {
      "POST /v1/variants": [409, { error: { code: "variant_exists", message: "exists" }, variant: s314 }],
    });
    await chooseCurl(user);
    await user.click(screen.getByRole("radio", { name: "New scheme" }));
    await user.clear(screen.getByRole("textbox", { name: "Reps" }));
    await user.type(screen.getByRole("textbox", { name: "Reps" }), "14");
    await user.type(screen.getByRole("textbox", { name: "Target lb" }), "99");
    await user.click(screen.getByRole("button", { name: "Add Curl · Standing · new scheme" }));
    expect(picked).toEqual([{ kind: "variant", variant: s314 }]);
  });

  it("Other… adds a variation in the sheet, then picks a scheme for it", async () => {
    const dec = { ...curl.variations[0], id: "dec", name: "Decline", display_name: "Curl · Decline", shown_variation_name: "Decline", sort_order: 3 };
    let list = [curl, squat];
    const { user, api } = render("routine", {
      "GET /v1/exercises": () => ({ items: list }),
      "POST /v1/exercises/:id/variations": () => ((list = [{ ...curl, variations: [...curl.variations, dec] }, squat]), [201, dec]),
      "POST /v1/variants": [201, variant(curl, { id: "d1" })],
    });
    await chooseCurl(user);
    await user.click(screen.getByRole("button", { name: "Other…" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a variation" });
    await user.type(within(sheet).getByRole("textbox", { name: "New variation" }), "Decline");
    await user.click(within(sheet).getByRole("button", { name: "Add Decline" }));
    expect(api.called("POST", "/v1/exercises/e-curl/variations")[0].body).toMatchObject({ name: "Decline" });
    expect(await screen.findByRole("radio", { name: "Decline" })).toHaveAttribute("aria-checked", "true");
    await user.type(screen.getByRole("textbox", { name: "Target lb" }), "20");
    await user.click(screen.getByRole("button", { name: "Add Curl · Decline · new scheme" }));
    expect(api.called("POST", "/v1/variants")[0].body).toMatchObject({ variation_id: "dec" });
  });

  it("a single-variation exercise skips step 1, and + Add a variation names both", async () => {
    const press = exercise({ name: "Press", variations: [{ id: "p1", name: null }] });
    const p310 = variant(press, { id: "p310", variation_id: "p1", sets: 3, reps: 10, target_weight: 4000 });
    const made = { ...press.variations[0], id: "p2", name: "Seated", display_name: "Press · Seated", shown_variation_name: "Seated" };
    const named = { ...press.variations[0], name: "Standing", display_name: "Press · Standing", shown_variation_name: "Standing" };
    let list = [press];
    const { user, api } = render("routine", {
      "GET /v1/exercises": () => ({ items: list }),
      "GET /v1/variants": { items: [p310] },
      "POST /v1/exercises/:id/variations": () => ((list = [{ ...press, variations: [named, made] }]), [201, made]),
      "POST /v1/variants": [201, variant(press, { id: "p2v" })],
    });
    await user.click(await screen.findByRole("button", { name: /^Press/ }));
    await screen.findByRole("radiogroup", { name: "Sets & reps" });
    expect(screen.queryByRole("radiogroup", { name: "1 · Which variation?" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Press · 3 × 10" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "+ Add a variation" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a variation" });
    const existing = within(sheet).getByRole("textbox", { name: /Existing variation/ });
    await user.clear(existing);
    await user.type(existing, "Standing");
    await user.type(within(sheet).getByRole("textbox", { name: "New variation" }), "Seated");
    await user.click(within(sheet).getByRole("button", { name: "Add Seated" }));
    expect(api.called("POST", "/v1/exercises/e-press/variations")[0].body).toMatchObject({ name: "Seated", existing_variation_name: "Standing" });
    expect(await screen.findByRole("radio", { name: "Seated" })).toHaveAttribute("aria-checked", "true");
    await user.type(screen.getByRole("textbox", { name: "Target lb" }), "30");
    await user.click(screen.getByRole("button", { name: "Add Press · Seated · new scheme" }));
    expect(api.called("POST", "/v1/variants")[0].body).toMatchObject({ variation_id: "p2" });
  });

  it("for a superset, an existing scheme is copied, not reused", async () => {
    const { user, api, picked } = render("superset");
    await chooseCurl(user);
    await user.click(screen.getByRole("button", { name: "Add Curl · Standing · 3 × 14" }));
    expect(api.called("POST", "/v1/variants")).toHaveLength(0);
    expect(picked[0]).toMatchObject({
      kind: "scheme",
      scheme: { variation_id: "std", style: "straight", sets: 3, reps: 14, target_weight: 2500 },
      displayName: "Curl · Standing",
    });
  });

  it("creates a new exercise with its first scheme in one step", async () => {
    const made = exercise({ name: "Cable Row", id: "row", muscle_group_ids: [gid("Back")] });
    const { user, api, picked } = render("routine", {
      "POST /v1/exercises": [201, made],
      "POST /v1/variants": [201, variant(made, { id: "rv" })],
    });
    await user.type(await screen.findByRole("searchbox", { name: "Search exercises" }), "Cable Row");
    await user.click(screen.getByRole("button", { name: /New exercise/ }));
    const f = screen.getByRole("form", { name: "New exercise" });
    expect(within(f).getByLabelText("Name")).toHaveValue("Cable Row");
    await user.click(within(f).getByRole("button", { name: "Create & add to routine" }));
    expect(within(f).getByText("Pick at least one muscle group.")).toBeInTheDocument();
    await user.click(within(f).getByRole("button", { name: "Legs" }));
    await user.type(within(f).getByRole("textbox", { name: "Target lb" }), "100");
    await user.click(within(f).getByRole("button", { name: "Create & add to routine" }));
    expect(api.called("POST", "/v1/exercises")[0].body).toMatchObject({ name: "Cable Row", muscle_group_ids: [gid("Legs")] });
    expect(api.called("POST", "/v1/variants")[0].body).toEqual({ variation_id: "row-std", style: "straight", sets: 3, reps: 10, target_weight: 10000 });
    expect(picked).toHaveLength(1);
  });

  it("trying again after the scheme fails keeps the exercise, or replaces it when edited", async () => {
    const made = exercise({ name: "Cable Row", id: "row" });
    let fails = 2;
    const { user, api, picked } = render("routine", {
      "POST /v1/exercises": [201, made],
      "DELETE /v1/exercises/:id": [204, null],
      "POST /v1/variants": () => (fails-- > 0 ? [500, { error: { code: "internal", message: "x" } }] : [201, variant(made, { id: "rv" })]),
    });
    await user.type(await screen.findByRole("searchbox", { name: "Search exercises" }), "Cable Row");
    await user.click(screen.getByRole("button", { name: /New exercise/ }));
    const f = screen.getByRole("form", { name: "New exercise" });
    await user.click(await within(f).findByRole("button", { name: "Legs" }));
    await user.type(within(f).getByRole("textbox", { name: "Target lb" }), "100");
    const submit = within(f).getByRole("button", { name: "Create & add to routine" });
    await user.click(submit);
    await within(f).findByRole("alert");
    await user.click(submit);
    await waitFor(() => expect(api.called("POST", "/v1/variants")).toHaveLength(2));
    expect(api.called("POST", "/v1/exercises")).toHaveLength(1);
    await waitFor(() => expect(submit).toBeEnabled());
    await user.type(within(f).getByLabelText("Name"), " 2");
    await user.click(submit);
    await waitFor(() => expect(picked).toHaveLength(1));
    expect(api.called("DELETE", "/v1/exercises/row")).toHaveLength(1);
    expect(api.called("POST", "/v1/exercises")).toHaveLength(2);
  });
});
