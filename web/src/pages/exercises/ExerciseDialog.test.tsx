import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { exercise, gid, groups } from "../../test/libraryFixtures";
import { ExerciseDialog } from "./ExerciseDialog";

/**
 * Renders the open Edit exercise dialog over a fake API.
 * @param e - The exercise to edit.
 * @returns What `renderApp` returns.
 */
function renderEdit(e: ReturnType<typeof exercise>) {
  return renderApp({
    ui: <ExerciseDialog open onOpenChange={() => {}} exercise={e} />,
    routes: {
      "GET /v1/muscle-groups": { items: groups },
      "PATCH /v1/exercises/:id": e,
      "PATCH /v1/variations/:id": e.variations[0],
    },
  });
}

describe("Edit exercise", () => {
  it("edits a single-variation exercise as one thing, saving tracking, load and notes to its variation", async () => {
    const dips = exercise({ name: "Dips", muscle_group_ids: [gid("Chest")], variations: [{ id: "d-1", name: null }] });
    const { user, api } = renderEdit(dips);
    const dialog = await screen.findByRole("dialog", { name: "Edit exercise" });
    await user.click(await within(dialog).findByRole("button", { name: "Arms" }));
    await user.click(within(dialog).getByRole("radio", { name: "Bodyweight" }));
    await user.type(within(dialog).getByLabelText("How to do it (optional)"), "Lean forward");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(api.called("PATCH", "/v1/exercises/e-dips")).toHaveLength(1));
    expect(api.called("PATCH", "/v1/variations/d-1")[0].body).toEqual({ load: "bodyweight", notes: "Lean forward" });
    expect(api.called("PATCH", "/v1/exercises/e-dips")[0].body).toEqual({ name: "Dips", muscle_group_ids: [gid("Chest"), gid("Arms")] });
  });

  it("shows only name and groups when the exercise has several variations", async () => {
    const curl = exercise({
      name: "Bicep Curl",
      variations: [
        { id: "c-1", name: "Seated" },
        { id: "c-2", name: "Standing" },
      ],
    });
    const { user, api } = renderEdit(curl);
    const dialog = await screen.findByRole("dialog", { name: "Edit exercise" });
    expect(within(dialog).queryByRole("radio", { name: "Bodyweight" })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("How to do it (optional)")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(api.called("PATCH", "/v1/exercises/e-bicep-curl")).toHaveLength(1));
    expect(api.called("PATCH", "/v1/variations/c-1")).toHaveLength(0);
  });
});
