import { draftToScheme, newDraft, sameRepsLessWeight, sameWeightFewerReps } from "./schemeDraft";

const weighted = { tracking: "weight_reps", load: "weighted" } as const;

describe("scheme drafts", () => {
  it("straight weight × reps in hundredths", () => {
    expect(draftToScheme({ ...newDraft(), sets: "4", reps: "8", weight: "22.5" }, "v1", weighted)).toEqual({
      scheme: { variation_id: "v1", style: "straight", sets: 4, reps: 8, target_weight: 2250 },
    });
  });
  it("needs a weight for weighted, defaults to BW or Unassisted otherwise", () => {
    expect(draftToScheme(newDraft(), "v1", weighted).problem).toMatch(/target weight/);
    expect(draftToScheme(newDraft(), "v1", { tracking: "weight_reps", load: "bodyweight" }).scheme?.target_weight).toBe(0);
    expect(draftToScheme(newDraft(), "v1", { tracking: "weight_reps", load: "assisted" }).scheme?.target_weight).toBe(0);
  });
  it("timed sets", () => {
    expect(draftToScheme({ ...newDraft(), seconds: "1:30" }, "v1", { tracking: "duration", load: "weighted" }).scheme).toEqual({
      variation_id: "v1", style: "straight", sets: 3, target_seconds: 90,
    });
  });
  it("drop sets in any direction, at least two steps", () => {
    const rising = { ...newDraft(), style: "drop" as const, sets: "1", steps: [{ reps: "6", weight: "95" }, { reps: "8", weight: "115" }] };
    expect(draftToScheme(rising, "v1", weighted).scheme).toEqual({
      variation_id: "v1", style: "drop", sets: 1, steps: [{ reps: 6, target_weight: 9500 }, { reps: 8, target_weight: 11500 }],
    });
    expect(draftToScheme({ ...rising, steps: rising.steps.slice(0, 1) }, "v1", weighted).problem).toMatch(/two steps/);
    expect(draftToScheme({ ...rising, steps: [{ reps: "6", weight: "" }, { reps: "8", weight: "1" }] }, "v1", weighted).problem).toMatch(/Step 1/);
  });
  it("rejects bad numbers", () => {
    expect(draftToScheme({ ...newDraft(), sets: "0" }, "v1", weighted).problem).toMatch(/Sets/);
    expect(draftToScheme({ ...newDraft(), reps: "x", weight: "1" }, "v1", weighted).problem).toMatch(/Reps/);
    expect(draftToScheme({ ...newDraft(), weight: "-5" }, "v1", weighted).problem).toMatch(/weight/);
  });
  it("quick fills", () => {
    const steps = [{ reps: "10", weight: "100" }, { reps: "8", weight: "" }, { reps: "6", weight: "" }];
    expect(sameRepsLessWeight(steps)).toEqual([{ reps: "10", weight: "100" }, { reps: "10", weight: "90" }, { reps: "10", weight: "80" }]);
    expect(sameWeightFewerReps(steps)).toEqual([{ reps: "10", weight: "100" }, { reps: "8", weight: "100" }, { reps: "6", weight: "100" }]);
  });
});

describe("to failure", () => {
  const weighted = { tracking: "weight_reps", load: "weighted" } as const;

  it("sends no reps for straight sets, and marks a drop step", () => {
    const d = { ...newDraft(), weight: "135", failure: true };
    expect(draftToScheme(d, "v", weighted).scheme).toEqual({ variation_id: "v", style: "straight", sets: 3, to_failure: true, target_weight: 13500 });
    const drop = { ...newDraft(), style: "drop" as const, sets: "1", steps: [{ reps: "12", weight: "40" }, { reps: "", weight: "30", failure: true }] };
    expect(draftToScheme(drop, "v", weighted).scheme?.steps).toEqual([
      { reps: 12, target_weight: 4000 },
      { reps: null, target_weight: 3000, to_failure: true },
    ]);
  });

  it("needs no time for a timed hold", () => {
    const d = { ...newDraft(), seconds: "", failure: true };
    expect(draftToScheme(d, "v", { tracking: "duration", load: "weighted" }).scheme).toEqual({ variation_id: "v", style: "straight", sets: 3, to_failure: true });
  });
});
