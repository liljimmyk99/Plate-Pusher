import type { Exercise } from "@/api";
import { exLoad, exTracking, variationName } from "./m7shim";

/** One source variation as it will land on the merged exercise. */
export interface MergeRow {
  variationId: string;
  source: string;
  from: string;
  name: string;
}

/**
 * Each source's variations, named after the source: its "Standard" becomes
 * the source's name, any other becomes "Source · Variation" (use case 19).
 */
export function mergeRows(sources: Exercise[]): MergeRow[] {
  return sources.flatMap((e) =>
    e.variations.map((v) => ({
      variationId: v.id,
      source: e.name,
      from: variationName(v),
      name: v.name === null || v.name.toLowerCase() === "standard" ? e.name : `${e.name} · ${v.name}`,
    })),
  );
}

/** Why the sources can't be merged at all, or null. */
export function mergeMismatch(sources: Exercise[]): string | null {
  if (sources.some((e) => exTracking(e) !== exTracking(sources[0])))
    return "These exercises track different things (weight × reps and duration), so they can't be merged.";
  if (sources.some((e) => exLoad(e) !== exLoad(sources[0]))) return "These exercises have different load types, so they can't be merged.";
  return null;
}
