import { type AmountDraft, amountText, fitWeight, isSupersetText, readAmount, readWeight, weightText } from "./rowText";

describe("import row manual entry", () => {
  it("writes the Amount grammar", () => {
    expect(amountText({ kind: "reps", sets: "3", reps: "10" })).toBe("3x10");
    expect(amountText({ kind: "timed", sets: "3", seconds: "60" })).toBe("3x60s");
    expect(amountText({ kind: "drop", steps: ["12", "10", "8"] })).toBe("12>10>8");
  });

  it("reads back the simple Amount forms only", () => {
    expect(readAmount("3 x 10")).toEqual({ kind: "reps", sets: "3", reps: "10" });
    expect(readAmount("3×60s")).toEqual({ kind: "timed", sets: "3", seconds: "60" });
    expect(readAmount("12 > 10 > 8")).toEqual({ kind: "drop", steps: ["12", "10", "8"] });
    expect(readAmount("15x12x12")).toBeNull();
    expect(readAmount("lots")).toBeNull();
  });

  it("writes the Weight grammar for each load", () => {
    expect(weightText({ load: "weighted", values: ["135"] })).toBe("135");
    expect(weightText({ load: "weighted", values: ["2.50"] })).toBe("2.5");
    expect(weightText({ load: "weighted", values: ["40", "30", "20"] })).toBe("40>30>20");
    expect(weightText({ load: "bodyweight", values: [""] })).toBe("BW");
    expect(weightText({ load: "bodyweight", values: ["0"] })).toBe("BW");
    expect(weightText({ load: "bodyweight", values: ["25"] })).toBe("BW + 25");
    expect(weightText({ load: "assisted", values: ["5"] })).toBe("5 pound assist");
  });

  it("reads back the simple Weight forms only", () => {
    expect(readWeight("135 lbs")).toEqual({ load: "weighted", values: ["135"] });
    expect(readWeight("BW")).toEqual({ load: "bodyweight", values: [""] });
    expect(readWeight("bw + 25")).toEqual({ load: "bodyweight", values: ["25"] });
    expect(readWeight("5 pound assist")).toEqual({ load: "assisted", values: ["5"] });
    expect(readWeight("assist 5")).toEqual({ load: "assisted", values: ["5"] });
    expect(readWeight("40>30>20")).toEqual({ load: "weighted", values: ["40", "30", "20"] });
    expect(readWeight("25 + bar(25)")).toBeNull();
  });

  it("gives a weighted drop one weight per step", () => {
    const drop: AmountDraft = { kind: "drop", steps: ["12", "10", "8"] };
    expect(fitWeight({ load: "weighted", values: ["40"] }, drop).values).toEqual(["40", "40", "40"]);
    expect(fitWeight({ load: "weighted", values: ["40", "30", "20"] }, { kind: "reps", sets: "3", reps: "10" }).values).toEqual(["40"]);
    expect(fitWeight({ load: "bodyweight", values: ["10"] }, drop).values).toEqual(["10"]);
  });

  it("spots superset rows", () => {
    expect(isSupersetText("Curl + Pushdown", "3x12", "30")).toBe(true);
    expect(isSupersetText("Iron Crosses Superset Pushups", "3x12", "30")).toBe(true);
    expect(isSupersetText("Curl", "3x12 ; 3x10", "30")).toBe(true);
    expect(isSupersetText("Curl", "3x12", "25 + bar(25)")).toBe(false);
  });
});

describe("failure in the Amount", () => {
  it("round-trips the manual forms", () => {
    for (const text of ["3xF", "3x8F", "3xFs", "3x45sF", "12>10>F"]) {
      expect(amountText(readAmount(text)!)).toBe(text);
    }
    expect(amountText(readAmount("2 x Max")!)).toBe("2xF");
  });
});
