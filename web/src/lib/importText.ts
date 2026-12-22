import type { ImportMember } from "@/api";
import { formatDuration, formatWeight, type LoadType } from "./weight";

/**
 * How a member's weights are read: assistance, added weight, or the weight lifted.
 *
 * @param m - The parsed member of a row.
 * @returns The load type to format its weights with.
 */
function loadOf(m: ImportMember): LoadType {
  if (m.assisted) return "assisted";
  if (m.bodyweight || m.blank_weight) return "bodyweight";
  return "weighted";
}

/**
 * What the parser made of a row's Amount and Weight, in words: `3 × 10 @ 135`, `3 sets: 15, 12, 12
 * @ 85`, `3 × 60s`, `12 @ 40 → 10 @ 30 → 8 @ 20`, `3 × Failure @ 135`, `3 sets: 12, 10, 8
 * (failure)`.
 *
 * @param m - The parsed member of a row.
 * @returns The description, or an empty string when it has no sets.
 */
export function describeMember(m: ImportMember): string {
  const load = loadOf(m);
  /**
   * One weight in words.
   *
   * @param hundredths - The weight.
   * @returns The label, or "no weight" when the cell was blank.
   */
  const w = (hundredths: number) => (m.blank_weight ? "no weight" : formatWeight(hundredths, load));
  const sets = m.sets;
  if (sets.length === 0) return "";
  /**
   * One set's count in words, or how it reached failure.
   *
   * @param n - The count, if one was given.
   * @param failure - Whether the set went to failure.
   * @param text - How to write the number; plain digits by default.
   * @returns The label.
   */
  const count = (n: number | null | undefined, failure: boolean | undefined, text: (n: number) => string = String) =>
    failure ? (n == null ? "Failure" : `${text(n)} (failure)`) : text(n ?? 0);
  if (m.style === "drop") {
    const steps = sets[0].segments.map((g) => `${count(g.reps, g.to_failure)} @ ${w(g.weight)}`).join(" → ");
    return sets.length > 1 ? `${sets.length} × ${steps}` : steps;
  }
  const seg = sets.map((s) => s.segments[0]);
  if (m.tracking === "duration") {
    const secs = seg.map((g) => count(g.seconds, g.to_failure, formatDuration));
    return secs.every((s) => s === secs[0]) ? `${sets.length} × ${secs[0]}` : `${sets.length} sets: ${secs.join(", ")}`;
  }
  const reps = seg.map((g) => count(g.reps, g.to_failure));
  const weights = seg.map((g) => g.weight);
  const sameWeight = weights.every((x) => x === weights[0]);
  const weightText = sameWeight ? w(weights[0]) : weights.map((x) => w(x)).join(" / ");
  const at = m.blank_weight ? "" : ` @ ${weightText}`;
  if (reps.every((r) => r === reps[0])) return `${sets.length} × ${reps[0]}${at}`;
  return `${sets.length} sets: ${reps.join(", ")}${at}`;
}
