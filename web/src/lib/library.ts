import type { Exercise } from "@/api";

/** "2 variations · 3 variants · never done" */
export function exerciseMeta(e: Exercise): string {
  const vs = e.variations.filter((v) => !v.archived).length;
  const parts = [`${vs} ${vs === 1 ? "variation" : "variations"}`, `${e.variant_count} ${e.variant_count === 1 ? "variant" : "variants"}`];
  parts.push(e.last_done ? `last done ${e.last_done}` : "never done");
  return parts.join(" · ");
}

