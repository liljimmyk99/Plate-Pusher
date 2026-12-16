import { screen, waitFor } from "@testing-library/react";
import type { Schemas } from "@/api";
import { encodeShareLine } from "@/lib/share";
import { exercise, groups } from "@/test/libraryFixtures";
import { renderApp } from "@/test/renderApp";
import { routineShare, withoutWeights, workoutShare } from "@/test/shareFixtures";

type Review = Schemas["ShareReview"];
const bench = exercise({ name: "Bench Press" });
const ref = { id: bench.id, name: bench.name, archived: false, tracking: "weight_reps" as const, load: "weighted" as const, variations: [{ id: "bv1", name: "Standard", archived: false }] } satisfies NonNullable<Review["names"][number]["exercise"]>;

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
    expect(await screen.findByText(/Your target stays/)).toHaveTextContent("You have Incline bench 3x10 @ 155. Your target stays.");
    const importBtn = screen.getByRole("button", { name: "Import" });
    expect(importBtn).toBeDisabled();
    expect(screen.getByText("1 exercise name still to answer.")).toBeInTheDocument();
    expect(screen.getByLabelText("Routine name")).toHaveValue("Push A (shared)");
    await user.click(screen.getByRole("combobox", { name: "Muscle group for Cable Fly" }));
    await user.click(await screen.findByRole("option", { name: "Chest" }));
    expect(importBtn).toBeEnabled();
    await user.click(importBtn);
    await waitFor(() => expect(api.called("POST", "/v1/shares/import")).toHaveLength(1));
    const body = api.called("POST", "/v1/shares/import")[0].body as Schemas["ShareImportRequest"];
    expect(body.resolutions).toEqual([{ name: "Cable Fly", action: "new", muscle_group_id: groups[1].id }]);
    expect(body.routine_name).toBe("Push A (shared)");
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
