import type { Exercise } from "@/api";

/** One source variation as it will land on the merged exercise. */
export interface MergeRow {
  variationId: string;
  source: string;
  /** The variation's own name; null for a source's only, unnamed variation. */
  from: string | null;
  name: string;
}

/**
 * Each source's variations, named after the source: an unnamed variation
 * becomes the source's name, any other "Source · Variation" (use case 19).
 */
export function mergeRows(sources: Exercise[]): MergeRow[] {
  return sources.flatMap((e) =>
    e.variations.map((v) => ({
      variationId: v.id,
      source: e.name,
      from: v.name,
      name: v.name === null ? e.name : `${e.name} · ${v.name}`,
    })),
  );
}

/** Each source's muscle groups the new exercise lacks: they become extras on its variations. */
export function extraGroups(sources: Exercise[], chosen: string[]): { source: string; groups: string[] }[] {
  return sources
    .map((e) => ({ source: e.name, groups: e.muscle_group_ids.filter((g) => !chosen.includes(g)) }))
    .filter((x) => x.groups.length > 0);
}
