import { screen, waitFor, within } from "@testing-library/react";
import type { Schemas } from "@/api";
import { encodeShareLine } from "@/lib/share";
import { exercise, groups, importRef } from "@/test/libraryFixtures";
import { renderApp } from "@/test/renderApp";
import { libraryShare, routineShare, routineShareV2, withoutWeights, workoutShare } from "@/test/shareFixtures";

type Review = Schemas["ShareReview"];
const bench = exercise({ name: "Bench Press" });
const ref = importRef({ ...bench, variations: [{ ...bench.variations[0], id: "bv1" }] });

/**
 * Builds the review of a shared routine: a known exercise and a new one.
 * @param over - The fields to set.
 * @returns The review.
 */
const review = (over: Partial<Review> = {}): Review => ({
  kind: "routine", name: "Push A", includes_weights: true,
  counts: { exercises: 2, variants: 2, supersets: 0, items: 2 },
  names: [
    { name: "Bench Press", kind: "exact", rows: 1, exercise: ref, similar: [], tracking: "weight_reps", load: "weighted", warnings: [] },
    { name: "Cable Fly", kind: "new", rows: 1, exercise: null, similar: [], tracking: "weight_reps", load: "weighted", warnings: [] },
  ],
  groups: [{ name: "Chest", match: { id: groups[1].id, name: "Chest", deprecated: false } }],
  variants: [
    { ref: "v1", exercise: "Bench Press", variation: "Incline bench", label: "3x10", status: "existing", own_target: "@ 155" },
    { ref: "v2", exercise: "Cable Fly", variation: "Standard", label: "10>8", status: "new", own_target: null },
  ],
  routine_name: "Push A (shared)", routine_name_taken: true,
  ...over,
});

/**
 * Fakes the API for reviewing and importing a share.
 * @param r - The review to answer the preview with.
 * @returns The routes.
 */
const routes = (r: Review) => ({
  "GET /v1/muscle-groups": { items: groups },
  "GET /v1/routine-groups": { items: [] },
  "POST /v1/shares/preview": r,
  "POST /v1/shares/import": { import_id: "i1", routine_id: "r9" },
  "GET /v1/routines/r9": [404, { error: { code: "not_found", message: "x" } }],
});

describe("share review", () => {
  it("blocks Import until new names are answered, then imports with the answers", async () => {
    const { api, user } = renderApp({ path: { pathname: "/import/share", state: { share: routineShare() } }, routes: routes(review()) });
    expect(await screen.findByText(/Your target stays/)).toHaveTextContent("You have Bench Press · Incline bench 3x10 @ 155. Your target stays.");
    const importBtn = screen.getByRole("button", { name: "Import" });
    expect(importBtn).toBeDisabled();
    expect(screen.getByText("1 exercise name still to answer.")).toBeInTheDocument();
    expect(screen.getByLabelText("Routine name")).toHaveValue("Push A (shared)");
    await user.click(await within(screen.getByRole("listitem", { name: "Cable Fly" })).findByRole("button", { name: "Chest" }));
    expect(importBtn).toBeEnabled();
    await user.click(importBtn);
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    const body = api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"];
    expect(body.resolutions).toEqual([{ name: "Cable Fly", action: "new", muscle_group_ids: [groups[1].id] }]);
    expect(body.routine_name).toBe("Push A (shared)");
  });

  it("names your unnamed variation when a shared named variation is added beside it", async () => {
    const solo = exercise({ name: "Bench Press", variations: [{ id: "bv1", name: null }] });
    const soloRef = importRef(solo);
    const r = review({
      names: [{ ...review().names[0], exercise: soloRef }, review().names[1]],
      variants: [
        { ref: "v1", exercise: "Bench Press", variation: "Incline bench", label: "3x10", status: "new", own_target: null },
        { ref: "v2", exercise: "Cable Fly", variation: null, label: "10>8", status: "new", own_target: null },
      ],
    });
    const { api, user } = renderApp({ path: { pathname: "/import/share", state: { share: routineShareV2() } }, routes: routes(r) });
    const row = await screen.findByRole("listitem", { name: "Bench Press · Incline bench" });
    await user.click(await within(screen.getByRole("listitem", { name: "Cable Fly" })).findByRole("button", { name: "Chest" }));
    const importBtn = screen.getByRole("button", { name: "Import" });
    expect(importBtn).toBeDisabled();
    expect(screen.getByText("Name the variation Bench Press already has.")).toBeInTheDocument();
    await user.type(within(row).getByLabelText("Name for Bench Press's current variation"), "Flat");
    expect(importBtn).toBeEnabled();
    await user.click(importBtn);
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    const body = api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"];
    expect(body.resolutions).toEqual([
      { name: "Cable Fly", action: "new", muscle_group_ids: [groups[1].id] },
      { name: "Bench Press", action: "same", existing_variation_name: "Flat" },
    ]);
  });

  it("asks for the unnamed variation's name when a new name is matched to any exercise in the library", async () => {
    const squat = exercise({ name: "Back Squat", variations: [{ id: "sq1", name: null }] });
    const share = routineShareV2();
    share.exercises = [{ ...share.exercises[0], name: "Quirky Lift" }];
    const r = review({
      names: [{ ...review().names[1], name: "Quirky Lift" }],
      variants: [{ ...review().variants[0], exercise: "Quirky Lift", status: "new", own_target: null }],
    });
    const { api, user } = renderApp({ path: { pathname: "/import/share", state: { share } }, routes: { ...routes(r), "GET /v1/exercises": { items: [squat] } } });
    await user.click(await screen.findByRole("combobox", { name: "Match Quirky Lift to an existing exercise" }));
    await user.click(await screen.findByRole("option", { name: "Back Squat" }));
    const importBtn = screen.getByRole("button", { name: "Import" });
    expect(importBtn).toBeDisabled();
    await user.type(screen.getByLabelText("Name for Back Squat's current variation"), "High bar");
    await user.click(importBtn);
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    const body = api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"];
    expect(body.resolutions).toEqual([{ name: "Quirky Lift", action: "same", exercise_id: squat.id, existing_variation_name: "High bar" }]);
  });

  it("leaves out unchecked variations and exercises of a library share", async () => {
    const mine = importRef(exercise({ name: "Bench Press", variations: [{ id: "bv1", name: "Flat" }] }));
    const r = review({
      kind: "library", name: "All exercises",
      names: [{ ...review().names[0], exercise: mine }, review().names[1]],
      variants: [
        { ref: "v1", exercise: "Bench Press", variation: "Flat", label: "3x10", status: "existing", own_target: "@ 155" },
        { ref: "v3", exercise: "Bench Press", variation: "Incline bench", label: "3x12", status: "new", own_target: null },
        { ref: "v2", exercise: "Cable Fly", variation: null, label: "10>8", status: "new", own_target: null },
      ],
      routine_name: "", routine_name_taken: false,
    });
    const { api, user } = renderApp({ path: { pathname: "/import/share", state: { share: libraryShare() } }, routes: { ...routes(r), "POST /v1/shares/import": { import_id: "i1" } } });
    const choose = await screen.findByRole("region", { name: "Choose what to import" });
    expect(screen.getByText("1 exercise name still to answer.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Routine name")).not.toBeInTheDocument();
    // Leaving out Cable Fly drops its name question; leaving out Incline keeps only Flat.
    await user.click(within(choose).getByRole("checkbox", { name: "Import Cable Fly" }));
    await user.click(within(choose).getByRole("checkbox", { name: "Import Bench Press · Incline bench" }));
    expect(within(choose).getByRole("checkbox", { name: "Import Bench Press" })).toHaveAttribute("data-state", "indeterminate");
    expect(screen.queryByRole("listitem", { name: "Cable Fly" })).not.toBeInTheDocument();
    expect(screen.getByText(/Creates 0 exercises and 0 variants; uses 1 of your exercises/)).toBeInTheDocument();
    const importBtn = screen.getByRole("button", { name: "Import" });
    expect(importBtn).toBeEnabled();
    await user.click(importBtn);
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    const body = api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"];
    expect(body.skip_variations).toEqual([
      { exercise: "Bench Press", variation: "Incline bench" },
      { exercise: "Cable Fly", variation: null },
    ]);
    expect(body.resolutions).toEqual([]);
  });

  it("sends a picked variation for names containing |, and drops it when the exercise's answer changes", async () => {
    const mine = importRef(exercise({ name: "Press", id: "e1", variations: [{ id: "a1", name: "Flat" }, { id: "a2", name: "Decline" }] }));
    const other = importRef(exercise({ name: "Push", id: "e2", variations: [{ id: "b1", name: "Flat" }, { id: "b2", name: "Decline" }] }));
    const share = routineShareV2();
    share.exercises = [{ ...share.exercises[0], name: "Press | Bench", variations: [{ ...share.exercises[0].variations[0], name: "Wide | Slow" }] }];
    const r = review({
      names: [{ ...review().names[0], name: "Press | Bench", kind: "similar", exercise: null, similar: [mine, other] }],
      variants: [{ ...review().variants[0], exercise: "Press | Bench", variation: "Wide | Slow", status: "new", own_target: null }],
    });
    const { api, user } = renderApp({ path: { pathname: "/import/share", state: { share } }, routes: { ...routes(r), "POST /v1/shares/import": [500, { error: { code: "internal", message: "x" } }] } });
    /** The variation maps sent so far. @returns One per import request. */
    const maps = () => api.called("POST", "/v1/shares/import").map((c) => (c.body as Schemas["ShareImportRequest"]).variation_map);
    await user.click(await screen.findByRole("button", { name: "Same exercise" }));
    await user.click(screen.getByRole("combobox", { name: "Variation for Press | Bench · Wide | Slow" }));
    await user.click(await screen.findByRole("option", { name: "Your Decline" }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(maps()).toEqual([[{ exercise: "Press | Bench", variation: "Wide | Slow", variation_id: "a2" }]]));

    await user.click(screen.getByRole("combobox", { name: /^Which exercise is Press \| Bench/ }));
    await user.click(await screen.findByRole("option", { name: "Push" }));
    expect(screen.getByRole("combobox", { name: "Variation for Press | Bench · Wide | Slow" })).toHaveTextContent("New variation");
    await waitFor(() => expect(screen.getByRole("button", { name: "Import" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(maps()).toHaveLength(2));
    expect(maps()[1]).toEqual([]);
  });

  it("asks for targets when the file has no weights", async () => {
    const share = withoutWeights(routineShare());
    const { api, user } = renderApp({
      path: { pathname: "/import/share", state: { share } },
      routes: routes(review({ includes_weights: false, names: [review().names[0]], variants: [{ ...review().variants[1] }] })),
    });
    const input = await screen.findByLabelText(/Target weight for Cable Fly, step 1/);
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    await user.type(input, "40");
    await user.type(screen.getByLabelText(/step 2/), "30");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    expect((api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"]).targets).toEqual([{ ref: "v2", step_weights: [4000, 3000] }]);
  });

  it("shows a shared workout read-only and only imports after Save as routine", async () => {
    const { api, user } = renderApp({
      path: { pathname: "/import/share", state: { share: workoutShare() } },
      routes: routes(review({ kind: "workout", names: [review().names[0]], variants: [] })),
    });
    expect((await screen.findAllByText("Shared workout · not in your history")).length).toBeGreaterThan(0);
    expect(screen.getByText("1. Bench Press · Incline bench: 135 × 10, 10, 9")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save as routine" }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    expect((api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"]).save_as_routine).toBe(true);
  });
});

describe("Import tab", () => {
  const routesBase = { "GET /v1/imports": { items: [] }, ...routes(review()) };

  it("opens the share review for a pasted message with a pp-share line", async () => {
    const { api, user } = renderApp({ path: "/import", routes: routesBase });
    const text = `Push A · a Plate Pusher routine\n\n${await encodeShareLine(routineShare())}`;
    await user.click(await screen.findByLabelText("Workout text"));
    await user.paste(text);
    await user.click(screen.getByRole("button", { name: "Review pasted text" }));
    expect(await screen.findByRole("button", { name: "Import" })).toBeInTheDocument();
    expect(api.called("POST", "/v1/imports")).toHaveLength(0);
    expect(api.called("POST", "/v1/shares/preview")).toHaveLength(1);
  });

  it("explains a cut-off line", async () => {
    const { user } = renderApp({ path: "/import", routes: routesBase });
    const line = await encodeShareLine(routineShare());
    await user.click(await screen.findByLabelText("Workout text"));
    await user.paste(line.slice(0, 60));
    await user.click(screen.getByRole("button", { name: "Review pasted text" }));
    expect(await screen.findByText("The share line is cut off. Ask the sender for the file instead.")).toBeInTheDocument();
  });
});
