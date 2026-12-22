import type { Routine, RoutineDetail, RoutineGroup } from "@/api";
import { lastDoneLabel, shortDate } from "@/lib/dates";
import { supersetName } from "@/lib/library";
import { variantLabel } from "@/lib/scheme";

/**
 * "5 items · never done"
 *
 * @param r - The routine.
 * @returns The text.
 */
export function routineMeta(r: Routine): string {
  return `${r.item_count} ${r.item_count === 1 ? "item" : "items"} · ${lastDoneLabel(r.last_done)}`;
}

/**
 * "Created Nov 1 · Modified Nov 2"
 *
 * @param r - The routine.
 * @returns The text.
 */
export function routineDates(r: Routine): string {
  return `Created ${shortDate(r.created_at)} · Modified ${shortDate(r.updated_at)}`;
}

/**
 * An item's name and scheme for compact lists.
 *
 * @param it - The item.
 * @returns Its name, its scheme and which kind it is.
 */
export function itemSummary(it: RoutineDetail["items"][number]): { name: string; scheme: string; kind: "straight" | "drop" | "superset" } {
  if (it.superset) return { name: supersetName(it.superset), scheme: "Superset", kind: "superset" };
  const v = it.variant!;
  return { name: v.display_name, scheme: variantLabel(v), kind: v.style };
}

/**
 * A name for a new routine in a group: "Legs A", then "Legs B", … Skips the names already taken, in
 * any group.
 *
 * @param group - The group, or undefined for No group.
 * @param routines - Every routine.
 * @returns The name: empty without a group, and the group's own name once A to Z are taken.
 */
export function suggestedName(group: RoutineGroup | undefined, routines: Routine[]): string {
  if (!group) return "";
  const taken = new Set(routines.map((r) => r.name.toLowerCase()));
  for (let i = 0; i < 26; i++) {
    const name = `${group.name} ${String.fromCharCode(65 + i)}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return group.name;
}
