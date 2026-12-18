import { screen, within } from "@testing-library/react";
import { suggestVariationName } from "@/lib/variationName";
import { VariationDetailsDialog } from "@/pages/exercises/VariationDetailsDialog";
import { renderApp } from "../../test/renderApp";
import { exercise, gid, groups, variant } from "../../test/libraryFixtures";
import { AddVariationSheet } from "./AddVariationSheet";
import { ArchiveVariationDialog } from "./ArchiveVariationDialog";

const pullover = exercise({
  name: "Dumbbell Pullover",
  muscle_group_ids: [gid("Chest"), gid("Back")],
  variations: [{ id: "only", name: null }],
});
const curl = exercise({
  name: "Curl",
  variations: [
    { id: "std", name: "Standing" },
    { id: "inc", name: "Incline" },
  ],
});
const routes = { "GET /v1/muscle-groups": { items: groups } };

describe("AddVariationSheet", () => {
  it("names the unnamed first variation too, with a live preview", async () => {
    const added: string[] = [];
    const { user, api } = renderApp({
      ui: <AddVariationSheet exercise={pullover} open onOpenChange={() => {}} onAdded={(v) => added.push(v.id)} />,
      routes: { ...routes, "POST /v1/exercises/:id/variations": [201, { ...pullover.variations[0], id: "cable" }] },
    });
    const sheet = await screen.findByRole("dialog", { name: "Add a variation" });
    expect(sheet).toHaveTextContent("Dumbbell Pullover becomes the title for both");
    const existing = within(sheet).getByRole("textbox", { name: /Existing variation/ });
    expect(existing).toHaveValue("Dumbbell");
    const preview = within(sheet).getByRole("group", { name: "You'll see" });
    expect(preview).toHaveTextContent("Dumbbell Pullover · Dumbbell");
    expect(preview).toHaveTextContent("You can rename either later.");

    await user.type(within(sheet).getByRole("textbox", { name: "New variation" }), "Cable");
    expect(preview).toHaveTextContent("Dumbbell Pullover · Cable");
    await user.clear(existing);
    await user.type(existing, "Free weight");
    expect(preview).toHaveTextContent("Dumbbell Pullover · Free weight");

    // The exercise's groups are fixed; the others are extras.
    expect(within(sheet).getByText("Always: Chest, Back ·")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Chest" })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Arms", pressed: false }));
    await user.click(within(sheet).getByRole("radio", { name: "Bodyweight" }));
    await user.click(within(sheet).getByRole("button", { name: "Add Cable" }));
    expect(api.called("POST", "/v1/exercises/e-dumbbell-pullover/variations")[0].body).toEqual({
      name: "Cable",
      existing_variation_name: "Free weight",
      load: "bodyweight",
      extra_muscle_group_ids: [gid("Arms")],
    });
    expect(added).toEqual(["cable"]);
  });

  it("asks only for the new one when every variation is named", async () => {
    const { user, api } = renderApp({
      ui: <AddVariationSheet exercise={curl} open onOpenChange={() => {}} />,
      routes: { ...routes, "POST /v1/exercises/:id/variations": [201, curl.variations[0]] },
    });
    const sheet = await screen.findByRole("dialog", { name: "Add a variation" });
    expect(within(sheet).queryByRole("textbox", { name: /Existing variation/ })).not.toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Add variation" })).toBeDisabled();
    await user.type(within(sheet).getByRole("textbox", { name: "New variation" }), "Preacher");
    expect(within(sheet).getByRole("group", { name: "You'll see" })).toHaveTextContent("Curl · Preacher");
    await user.type(within(sheet).getByLabelText(/How to do it/), "Elbows on the pad");
    await user.click(within(sheet).getByRole("button", { name: "Add Preacher" }));
    expect(api.called("POST", "/v1/exercises/e-curl/variations")[0].body).toEqual({
      name: "Preacher",
      load: "weighted",
      extra_muscle_group_ids: [],
      notes: "Elbows on the pad",
    });
  });

  it("shows server errors by code at the right field", async () => {
    const { user } = renderApp({
      ui: <AddVariationSheet exercise={pullover} open onOpenChange={() => {}} />,
      routes: { ...routes, "POST /v1/exercises/:id/variations": [400, { error: { code: "variation_name_required", message: "x" } }] },
    });
    const sheet = await screen.findByRole("dialog", { name: "Add a variation" });
    await user.type(within(sheet).getByRole("textbox", { name: "New variation" }), "Cable");
    await user.click(within(sheet).getByRole("button", { name: "Add Cable" }));
    expect(await within(sheet).findByText("Name the one you have too.")).toBeInTheDocument();
  });

  it("suggests a name from the equipment or load", () => {
    expect(suggestVariationName({ name: "Dumbbell Pullover" }, { load: "weighted" })).toBe("Dumbbell");
    expect(suggestVariationName({ name: "Dips" }, { load: "bodyweight" })).toBe("Bodyweight");
    expect(suggestVariationName({ name: "Squat" }, { load: "weighted" })).toBe("Original");
  });
});

describe("ArchiveVariationDialog", () => {
  it("archiving down to one shows the display name before and after", async () => {
    const { user, api } = renderApp({
      ui: <ArchiveVariationDialog exercise={curl} variation={curl.variations[1]} open onOpenChange={() => {}} />,
      routes: { "POST /v1/variations/:id/archive": curl.variations[1] },
    });
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Incline?" });
    expect(dialog).toHaveTextContent("Standing will be the only variation left, so it shows as just Curl everywhere.");
    expect(dialog).toHaveTextContent("comes back if you restore Incline");
    expect(dialog).toHaveTextContent("Curl · Standing → Curl");
    await user.click(within(dialog).getByRole("button", { name: "Archive Incline" }));
    expect(api.called("POST", "/v1/variations/inc/archive")).toHaveLength(1);
  });

  it("an ordinary archive keeps the names", async () => {
    const three = exercise({ name: "Row", variations: [{ id: "a", name: "Cable" }, { id: "b", name: "Barbell" }, { id: "c", name: "Machine" }] });
    renderApp({ ui: <ArchiveVariationDialog exercise={three} variation={three.variations[0]} open onOpenChange={() => {}} /> });
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Cable?" });
    expect(dialog).toHaveTextContent("Cable leaves pickers until you restore it.");
    expect(dialog).toHaveTextContent("Cable's variants and their history stay in History and Analytics.");
    expect(dialog).not.toHaveTextContent("Before → after");
  });
});

describe("VariationDetailsDialog", () => {
  it("shows tracking and load locked with the reason once there is history", async () => {
    const done = variant(curl, { id: "v1", variation_id: "inc", last_done: "2026-11-02" });
    renderApp({
      ui: <VariationDetailsDialog exercise={curl} variation={curl.variations[1]} open onOpenChange={() => {}} />,
      routes: { ...routes, "GET /v1/variants": { items: [done] } },
    });
    const dialog = await screen.findByRole("dialog", { name: "Edit Curl · Incline" });
    expect(await within(dialog).findByText("Weighted · can't change once the variation has logged sets.")).toBeInTheDocument();
    expect(within(dialog).getByText("Weight × reps · can't change once the variation has variants.")).toBeInTheDocument();
  });

  it("sends only changed fields and shows load_locked by code", async () => {
    const { user, api } = renderApp({
      ui: <VariationDetailsDialog exercise={curl} variation={curl.variations[1]} open onOpenChange={() => {}} />,
      routes: {
        ...routes,
        "GET /v1/variants": { items: [] },
        "PATCH /v1/variations/:id": [409, { error: { code: "load_locked", message: "locked" } }],
      },
    });
    const dialog = await screen.findByRole("dialog", { name: "Edit Curl · Incline" });
    await user.clear(within(dialog).getByRole("textbox", { name: "Name" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Incline bench");
    await user.click(within(dialog).getByRole("radio", { name: "Assisted" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(api.called("PATCH", "/v1/variations/inc")[0].body).toEqual({ name: "Incline bench", load: "assisted" });
    expect(await within(dialog).findByText("Weighted · can't change once the variation has logged sets.")).toBeInTheDocument();
  });
});
