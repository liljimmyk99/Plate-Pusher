import { memberLetter, schemeLabel, targetLabel, variantLabel } from "./scheme";

const base = { style: "straight", sets: 3, reps: 14, to_failure: false, steps: [], target_weight: 9500, target_seconds: null, tracking: "weight_reps", load: "weighted" } as const;

describe("scheme labels", () => {
  it("straight weight × reps", () => expect(variantLabel(base)).toBe("3 × 14 @ 95"));
  it("bodyweight", () => {
    expect(variantLabel({ ...base, load: "bodyweight", target_weight: 0 })).toBe("3 × 14 BW");
    expect(variantLabel({ ...base, load: "bodyweight", target_weight: 2500 })).toBe("3 × 14 @ BW + 25");
  });
  it("assisted", () => expect(targetLabel({ ...base, load: "assisted", target_weight: 2000 })).toBe("@ Assist 20"));
  it("duration", () =>
    expect(variantLabel({ ...base, tracking: "duration", reps: null, target_weight: null, target_seconds: 60 })).toBe("3 × 60s"));
  it("drop, any direction", () => {
    const drop = { ...base, style: "drop", sets: 1, reps: null, target_weight: null, steps: [
      { reps: 6, target_weight: 9500 }, { reps: 8, target_weight: 11500 }, { reps: 10, target_weight: 13500 }] } as const;
    expect(schemeLabel(drop)).toBe("6 → 8 → 10");
    expect(variantLabel(drop)).toBe("6 → 8 → 10 @ 95 → 115 → 135");
    expect(schemeLabel({ ...drop, sets: 2 })).toBe("2 × 6 → 8 → 10");
  });
  it("to failure", () => {
    expect(variantLabel({ ...base, reps: null, to_failure: true })).toBe("3 × Failure @ 95");
    expect(schemeLabel({ ...base, tracking: "duration", reps: null, to_failure: true })).toBe("3 × Failure");
    const steps = [{ reps: 12, target_weight: 4000 }, { reps: null, target_weight: 3000, to_failure: true }];
    expect(schemeLabel({ ...base, style: "drop", sets: 1, reps: null, steps })).toBe("12 → Failure");
  });
  it("member letters", () => expect([1, 2, 3].map(memberLetter)).toEqual(["A", "B", "C"]));
});
