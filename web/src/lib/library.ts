import type { Exercise, Superset, Variant } from "@/api";
import { dayLabel } from "./dates";

/**
 * "2 variations · 3 variants · never done"; a count of one says nothing, so it is left out.
 *
 * @param e - The exercise.
 * @returns The line.
 */
export function exerciseMeta(e: Exercise): string {
  const vs = e.variations.filter((v) => !v.archived).length;
  return [
    vs !== 1 && `${vs} variations`,
    e.variant_count !== 1 && `${e.variant_count} variants`,
    e.last_done ? `last done ${dayLabel(e.last_done)}` : "never done",
  ]
    .filter(Boolean)
    .join(" · ");
}


/**
 * "Arms A, Pull" or "Not in a routine".
 *
 * @param v - The variant.
 * @returns The routines that use it.
 */
export function usedByLabel(v: Pick<Variant, "used_by">): string {
  return v.used_by.length ? v.used_by.map((r) => r.name).join(", ") : "Not in a routine";
}

/**
 * "with Tricep Pushdown" for a member of a superset: the other members named.
 *
 * @param s - The superset.
 * @param v - The member to leave out.
 * @returns The label.
 */
export function withOthers(s: Superset, v: Variant): string {
  const others = s.members.filter((m) => m.variant.id !== v.id).map((m) => m.variant.display_name);
  return `with ${others.join(" + ")}`;
}

/**
 * "Curl + Pushdown" (or the superset's own name).
 *
 * @param s - The superset.
 * @returns The name.
 */
export function supersetName(s: Superset): string {
  return s.name ?? s.members.map((m) => m.variant.display_name).join(" + ");
}
