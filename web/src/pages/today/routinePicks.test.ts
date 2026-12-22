import { routine, routineGroup } from "../../test/libraryFixtures";
import { routineSections } from "./routinePicks";

/**
 * Reduces the sections to names, to compare them.
 * @param s - The sections.
 * @returns Each section's group name (null for No group), picked routine and other routines.
 */
const names = (s: ReturnType<typeof routineSections>) => s.map((x) => [x.group?.name ?? null, x.pick.name, x.rest.map((r) => r.name)]);

describe("routineSections", () => {
  const groups = [routineGroup("legs", "Legs", 1), routineGroup("push", "Push", 2), routineGroup("pull", "Pull", 3)];

  it("picks the routine gone longest per group, never done first, and orders groups by it", () => {
    const s = routineSections(
      [
        routine({ id: "la", name: "Legs A", group_id: "legs", sort_order: 1, last_done: "2026-12-01" }),
        routine({ id: "lb", name: "Legs B", group_id: "legs", sort_order: 2, last_done: "2026-11-20" }),
        routine({ id: "pa", name: "Push A", group_id: "push", sort_order: 1, last_done: "2026-12-10" }),
        routine({ id: "pb", name: "Push B", group_id: "push", sort_order: 2, last_done: null }),
        routine({ id: "xa", name: "Pull A", group_id: "pull", sort_order: 1, last_done: "2026-12-12" }),
      ],
      groups,
    );
    expect(names(s)).toEqual([
      ["Push", "Push B", ["Push A"]],
      ["Legs", "Legs B", ["Legs A"]],
      ["Pull", "Pull A", []],
    ]);
  });

  it("keeps the user's order on ties, within and across groups, with No group last", () => {
    const s = routineSections(
      [
        // Listed out of order on purpose: sort_order decides.
        routine({ id: "n", name: "Loose", sort_order: 1 }),
        routine({ id: "x2", name: "Pull B", group_id: "pull", sort_order: 2 }),
        routine({ id: "x1", name: "Pull A", group_id: "pull", sort_order: 1 }),
        routine({ id: "l1", name: "Legs A", group_id: "legs", sort_order: 1 }),
      ],
      groups,
    );
    expect(names(s)).toEqual([
      ["Legs", "Legs A", []],
      ["Pull", "Pull A", ["Pull B"]],
      [null, "Loose", []],
    ]);
  });

  it("places No group by its pick like any group, and treats an unknown group as No group", () => {
    const s = routineSections(
      [
        routine({ id: "l1", name: "Legs A", group_id: "legs", last_done: "2026-12-01" }),
        routine({ id: "n1", name: "Loose", last_done: "2026-11-01" }),
        routine({ id: "g1", name: "Ghost", group_id: "gone", sort_order: 2, last_done: "2026-12-14" }),
      ],
      groups,
    );
    expect(names(s)).toEqual([
      [null, "Loose", ["Ghost"]],
      ["Legs", "Legs A", []],
    ]);
  });
});
