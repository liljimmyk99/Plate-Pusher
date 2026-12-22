import { exercise, variant } from "../test/libraryFixtures";
import { isoEntry, loggedSet, workout } from "../test/workoutFixtures";
import { dropSegment, elapsedLabel, entryProgress, firstOpenEntry, initialRows, lastTimeLabel, parseWeightText, rowToSegments, setLabel, stepWeightText, followSegments, segmentLabel } from "./logging";

const bench = exercise({ name: "Bench" });

describe("logging helpers", () => {
  it("prefills rows from the scheme and target, minus sets logged", () => {
    const v = variant(bench, { sets: 3, reps: 10, target_weight: 13500 });
    const rows = initialRows(v, 1);
    expect(rows).toHaveLength(2);
    expect(rows[0].segments).toEqual([{ weight: "135", amount: "10" }]);
    // A drop variant prefills each step.
    const d = variant(bench, { style: "drop", sets: 1, reps: null, target_weight: null, steps: [{ reps: 10, target_weight: 9500 }, { reps: 8, target_weight: 11500 }] });
    expect(initialRows(d, 0)[0].segments).toEqual([{ weight: "95", amount: "10" }, { weight: "115", amount: "8" }]);
  });

  it("parses and steps weights in hundredths, never below zero", () => {
    expect(parseWeightText("132.5")).toBe(13250);
    expect(parseWeightText("")).toBe(0);
    expect(parseWeightText("1.234")).toBeNull();
    expect(stepWeightText("135", 500)).toBe("140");
    expect(stepWeightText("2.5", -500)).toBe("0");
    expect(stepWeightText("135", 250)).toBe("137.5");
    expect(dropSegment({ weight: "135", amount: "8" }, 1000)).toEqual({ weight: "125", amount: "8" });
  });

  it("turns rows into segments or a message", () => {
    const v = variant(bench);
    expect(rowToSegments({ key: "a", status: "pending", segments: [{ weight: "135", amount: "10" }, { weight: "95", amount: "6" }] }, v)).toEqual([
      { weight: 13500, reps: 10 },
      { weight: 9500, reps: 6 },
    ]);
    expect(rowToSegments({ key: "a", status: "pending", segments: [{ weight: "abc", amount: "10" }] }, v)).toMatch(/weight/);
    expect(rowToSegments({ key: "a", status: "pending", segments: [{ weight: "1", amount: "" }] }, v)).toMatch(/reps/);
    const plank = variant(exercise({ name: "Plank", tracking: "duration" }), { reps: null, target_seconds: 60 });
    expect(rowToSegments({ key: "a", status: "pending", segments: [{ weight: "0", amount: "45" }] }, plank)).toEqual([{ weight: 0, seconds: 45 }]);
  });

  it("labels sets and last time", () => {
    const s = loggedSet("v", [[14000, 12], [12000, 10], [10000, 8]]);
    expect(setLabel(s, "weighted")).toBe("12@140 > 10@120 > 8@100");
    expect(setLabel(loggedSet("v", [[2500, 8]]), "bodyweight")).toBe("BW + 25 × 8");
    expect(lastTimeLabel([loggedSet("v", [[13500, 10]]), loggedSet("v", [[13500, 9]])], "weighted")).toBe("Last: 135 × 10, 9");
    expect(lastTimeLabel([loggedSet("v", [[13500, 10]]), loggedSet("v", [[14000, 8]])], "weighted")).toBe("Last: 135 × 10, 140 × 8");
    expect(lastTimeLabel([], "weighted")).toBe("");
  });

  it("finds the entry to resume and its progress", () => {
    const v = variant(bench, { id: "v1", sets: 2 });
    const w = workout({
      entries: [
        isoEntry("e1", v, { sets: [loggedSet("v1", [[1, 1]]), loggedSet("v1", [[1, 1]])] }),
        isoEntry("e2", v, { status: "skipped" }),
        isoEntry("e3", v, { sets: [loggedSet("v1", [[1, 1]])] }),
      ],
    });
    expect(entryProgress(w.entries[0])).toEqual({ planned: 2, logged: 2, complete: true });
    expect(firstOpenEntry(w)).toBe(2);
    expect(elapsedLabel("2026-11-28T10:00:00Z", Date.parse("2026-11-28T10:18:24Z"))).toBe("18:24");
    expect(elapsedLabel("2026-11-28T10:00:00Z", Date.parse("2026-11-28T11:02:03Z"))).toBe("1:02:03");
  });
});

describe("sets to failure", () => {
  const timed = { tracking: "weight_reps" } as const;

  it("saves a blank count as failure, and a typed one with the mark", () => {
    /**
     * Builds a pending set row at 135 lb, marked to failure.
     * @param amount - The count typed in the row, "" for none.
     * @returns The row.
     */
    const row = (amount: string) => ({ key: "r", status: "pending" as const, segments: [{ weight: "135", amount, failure: true }] });
    expect(rowToSegments(row(""), timed)).toEqual([{ weight: 13500, to_failure: true }]);
    expect(rowToSegments(row("8"), timed)).toEqual([{ weight: 13500, reps: 8, to_failure: true }]);
  });

  it("reads them back", () => {
    const seg = { weight: 13500, reps: null, seconds: null, to_failure: true };
    expect(segmentLabel(seg, "weighted")).toBe("135 × Failure");
    expect(segmentLabel({ ...seg, reps: 8 }, "weighted")).toBe("135 × 8 (failure)");
  });

  it("never carries a failure count to the next row", () => {
    const done = [{ weight: "140", amount: "9", failure: true }];
    expect(followSegments(done, [{ weight: "135", amount: "", failure: true }])).toEqual([{ weight: "140", amount: "", failure: true }]);
  });
});
