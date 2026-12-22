import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, groups, superset, variant } from "../../test/libraryFixtures";
import type { Superset } from "../../api";
import { AddSupersetDialog } from "./AddSupersetDialog";

const curl = exercise({
  name: "Curl",
  variations: [
    { id: "std", exercise_id: "e-curl", name: "Standing", sort_order: 1, archived: false, notes: null },
    { id: "inc", exercise_id: "e-curl", name: "Incline bench", sort_order: 2, archived: false, notes: null },
  ],
});
const push = exercise({ name: "Pushdown" });
const saved = superset("s9", [variant(curl, { id: "a" }), variant(curl, { id: "b", variation_id: "inc" })]);

/**
 * Renders the open superset dialog over a fake API.
 * @param routes - Extra or replacement routes.
 * @param edit - The superset to edit; left out to create one.
 * @returns What `renderApp` returns, plus `done`, the supersets passed to `onDone`.
 */
function render(routes: Record<string, unknown> = {}, edit?: Superset) {
  const done: Superset[] = [];
  const r = renderApp({
    ui: <AddSupersetDialog open onOpenChange={() => {}} superset={edit} onDone={(s) => done.push(s)} />,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises": { items: [curl, push] },
      "GET /v1/variants": { items: [] },
      "GET /v1/supersets": { items: [] },
      "POST /v1/supersets": [201, saved],
      ...routes,
    },
  });
  return { ...r, done };
}

/**
 * Adds a member with a new scheme. The exercise must be Curl, whose name is in the last button.
 * @param user - The userEvent instance.
 * @param name - Matches the exercise's button.
 * @param variation - The variation's name.
 * @param weight - The target weight in pounds to type.
 */
async function addMember(user: ReturnType<typeof render>["user"], name: RegExp, variation: string, weight: string) {
  await user.click(await screen.findByRole("button", { name: "Add member" }));
  await user.click(await screen.findByRole("button", { name }));
  await user.click(screen.getByRole("radio", { name: variation }));
  await user.type(screen.getByRole("textbox", { name: "Target lb" }), weight);
  await user.click(screen.getByRole("button", { name: `Add Curl · ${variation} · new scheme` }));
}

describe("superset builder", () => {
  it("builds a superset with the same exercise twice in different variations", async () => {
    const { user, api, done } = render();
    await addMember(user, /^Curl/, "Standing", "30");
    expect(screen.getByRole("button", { name: "Add superset to routine" })).toBeDisabled();
    await addMember(user, /^Curl/, "Incline bench", "20");
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual([
      "A · Curl · Standing",
      "B · Curl · Incline bench",
    ]);
    await user.click(screen.getByRole("button", { name: "Move B" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    await user.type(screen.getByRole("textbox", { name: "Name (optional)" }), "Curl pair");
    await user.click(screen.getByRole("button", { name: "Add superset to routine" }));
    expect(api.called("POST", "/v1/supersets")[0].body).toEqual({
      name: "Curl pair",
      members: [
        { scheme: { variation_id: "inc", style: "straight", sets: 3, reps: 10, target_weight: 2000 } },
        { scheme: { variation_id: "std", style: "straight", sets: 3, reps: 10, target_weight: 3000 } },
      ],
    });
    expect(done).toEqual([saved]);
  });

  it("reuses an existing superset in one tap", async () => {
    const { user, done, api } = render({ "GET /v1/supersets": { items: [saved] } });
    await user.click(await screen.findByRole("button", { name: /Curl · Standing \+ Curl · Incline bench/ }));
    expect(done).toEqual([saved]);
    expect(api.called("POST", "/v1/supersets")).toHaveLength(0);
  });

  it("explains a duplicate member", async () => {
    const { user } = render({
      "POST /v1/supersets": [400, { error: { code: "superset_duplicate_member", message: "dup" } }],
    });
    await addMember(user, /^Curl/, "Standing", "30");
    await addMember(user, /^Curl/, "Standing", "30");
    await user.click(screen.getByRole("button", { name: "Add superset to routine" }));
    expect(await screen.findByText(/in the superset twice/)).toBeInTheDocument();
  });

  it("edits an existing superset's members, keeping them by variant", async () => {
    const { user, api } = render({ "PUT /v1/supersets/:id/members": saved }, saved);
    await screen.findByRole("form", { name: "Edit superset" });
    await user.click(screen.getByRole("button", { name: "Move A" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to bottom" }));
    await user.click(screen.getByRole("button", { name: "Save superset" }));
    expect(api.called("PUT", "/v1/supersets/s9/members")[0].body).toEqual({ members: [{ variant_id: "b" }, { variant_id: "a" }] });
  });
});
