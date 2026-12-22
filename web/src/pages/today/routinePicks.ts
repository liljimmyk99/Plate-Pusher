import type { Routine, RoutineGroup } from "@/api";

/** One routine group on Today or the Start sheet: its most overdue routine, then the rest in the user's order. */
export type RoutineSection = {
  /** The group, or null for No group. */
  group: RoutineGroup | null;
  pick: Routine;
  rest: Routine[];
};

/**
 * Compares two last-done dates, most overdue first. Never done (null) sorts before any date; older
 * dates before newer.
 *
 * @param a - One date.
 * @param b - The other date.
 * @returns Negative, zero or positive, as a sort needs.
 */
const overdue = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1);

/**
 * Today's grouped list (use case 18): one pick per group, the routine gone longest without being
 * done (never done first; ties keep the user's order), groups ordered by their pick, most overdue
 * first (ties: group order, No group last). Groups with no routines are left out.
 *
 * @param routines - Every routine.
 * @param groups - Every group.
 * @returns One section per group that has routines.
 */
export function routineSections(routines: Routine[], groups: RoutineGroup[]): RoutineSection[] {
  const ordered = [...groups].sort((a, b) => a.sort_order - b.sort_order);
  const index = new Map(ordered.map((g, i) => [g.id, i]));
  /**
   * A routine's group as its place in the user's order. A group id we don't know (deleted
   * meanwhile) counts as No group.
   *
   * @param r - The routine.
   * @returns The place; No group comes last.
   */
  const slot = (r: Routine) => index.get(r.group_id ?? "") ?? ordered.length;
  const byUser = [...routines].sort((a, b) => slot(a) - slot(b) || a.sort_order - b.sort_order);
  const buckets = new Map<number, Routine[]>();
  for (const r of byUser) buckets.set(slot(r), [...(buckets.get(slot(r)) ?? []), r]);
  const sections = [...buckets].map(([i, list]): RoutineSection => {
    const pick = list.reduce((best, r) => (overdue(r.last_done, best.last_done) < 0 ? r : best));
    return { group: ordered[i] ?? null, pick, rest: list.filter((r) => r !== pick) };
  });
  // Array.prototype.sort is stable, so ties keep the user's group order.
  return sections.sort((a, b) => overdue(a.pick.last_done, b.pick.last_done));
}
