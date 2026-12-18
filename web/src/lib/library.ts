import type { Exercise, Superset, Variant } from "@/api";

/** "2 variations · 3 variants · never done" */
export function exerciseMeta(e: Exercise): string {
  const vs = e.variations.filter((v) => !v.archived).length;
  const parts = [`${vs} ${vs === 1 ? "variation" : "variations"}`, `${e.variant_count} ${e.variant_count === 1 ? "variant" : "variants"}`];
  parts.push(e.last_done ? `last done ${e.last_done}` : "never done");
  return parts.join(" · ");
}


/** "Arms A, Pull" or "Not in a routine". */
export function usedByLabel(v: Pick<Variant, "used_by">): string {
  return v.used_by.length ? v.used_by.map((r) => r.name).join(", ") : "Not in a routine";
}

/** "with Tricep Pushdown" for a member of a superset: the other members named. */
export function withOthers(s: Superset, v: Variant): string {
  const others = s.members.filter((m) => m.variant.id !== v.id).map((m) => m.variant.display_name);
  return `with ${others.join(" + ")}`;
}

/** "Curl + Pushdown" (or the superset's own name). */
export function supersetName(s: Superset): string {
  return s.name ?? s.members.map((m) => m.variant.display_name).join(" + ");
}
