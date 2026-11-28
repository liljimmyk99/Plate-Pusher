import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, groups } from "../../test/libraryFixtures";

const curl = exercise({
  name: "Curl",
  notes: "Elbows in\nSlow down",
  variations: [
    { id: "std", exercise_id: "e-curl", name: "Standing", sort_order: 1, archived: false },
    { id: "inc", exercise_id: "e-curl", name: "Incline bench", sort_order: 2, archived: false },
  ],
});

function render(routes: Record<string, unknown> = {}) {
  return renderApp({
    path: "/exercises/e-curl",
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "GET /v1/exercises/:id": curl,
      "GET /v1/variants": { items: [] },
      "GET /v1/supersets": { items: [] },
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
});
