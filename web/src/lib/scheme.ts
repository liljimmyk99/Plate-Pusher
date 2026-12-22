/**
 * How variants read on screen: "3 × 14 @ 95", "10 → 8 → 6 @ 135 → 115 → 95",
 * "3 × 10 BW", "3 × 60s". One place, so every screen says it the same way.
 */
import type { Schemas } from "@/api";
import { formatDuration, formatWeight } from "./weight";

type Variant = Pick<Schemas["Variant"], "style" | "sets" | "reps" | "to_failure" | "target_weight" | "target_seconds" | "tracking" | "load"> & {
  steps: readonly Schemas["VariantStep"][];
};

/**
 * The scheme alone: "3 × 14", "10 → 8 → Failure" (or "2 × 10 → 8"), "3 × 60s" for timed sets, "3 ×
 * Failure".
 *
 * @param v - The variant.
 * @returns The label.
 */
export function schemeLabel(v: Variant): string {
  if (v.style === "drop") {
    const reps = v.steps.map((s) => (s.to_failure ? "Failure" : s.reps)).join(" → ");
    return v.sets > 1 ? `${v.sets} × ${reps}` : reps;
  }
  if (v.to_failure) return `${v.sets} × Failure`;
  if (v.tracking === "duration") return `${v.sets} × ${formatDuration(v.target_seconds ?? 0)}`;
  return `${v.sets} × ${v.reps ?? 0}`;
}

/**
 * The target load alone: "@ 95", "BW", "@ BW + 25", "@ Assist 5", "@ 135 → 115 → 95"; empty for
 * timed sets.
 *
 * @param v - The variant.
 * @returns The label.
 */
export function targetLabel(v: Variant): string {
  if (v.style === "drop") return `@ ${v.steps.map((s) => formatWeight(s.target_weight, v.load)).join(" → ")}`;
  if (v.tracking === "duration") return "";
  const w = v.target_weight ?? 0;
  if (v.load === "bodyweight" && w === 0) return "BW";
  return `@ ${formatWeight(w, v.load)}`;
}

/**
 * Scheme and target together: "3 × 14 @ 95".
 *
 * @param v - The variant.
 * @returns The label.
 */
export function variantLabel(v: Variant): string {
  const t = targetLabel(v);
  return t ? `${schemeLabel(v)} ${t}` : schemeLabel(v);
}

/**
 * "Straight" or "Drop set".
 *
 * @param v - The variant.
 * @returns The label.
 */
export function styleLabel(v: Pick<Variant, "style">): string {
  return v.style === "drop" ? "Drop set" : "Straight";
}

/**
 * "A", "B", … for superset member positions (1-based).
 *
 * @param position - The member's position, from 1.
 * @returns The letter.
 */
export function memberLetter(position: number): string {
  return String.fromCharCode(64 + position);
}
