import type { ImportMember } from "@/api";
import { formatDuration, formatWeight, type LoadType } from "./weight";

/** How a member's weights are read: assistance, added weight, or the weight lifted. */
function loadOf(m: ImportMember): LoadType {
  if (m.assisted) return "assisted";
  if (m.bodyweight || m.blank_weight) return "bodyweight";
  return "weighted";
}

/**
 * What the parser made of a row's Amount and Weight, in words:
 * `3 × 10 @ 135`, `3 sets: 15, 12, 12 @ 85`, `3 × 60s`, `12 @ 40 → 10 @ 30 → 8 @ 20`.
 */
export function describeMember(m: ImportMember): string {
  const load = loadOf(m);
  const w = (hundredths: number) => (m.blank_weight ? "no weight" : formatWeight(hundredths, load));
  const sets = m.sets;
  if (sets.length === 0) return "";
  if (m.style === "drop") {
    const steps = sets[0].segments.map((g) => `${g.reps ?? 0} @ ${w(g.weight)}`).join(" → ");
    return sets.length > 1 ? `${sets.length} × ${steps}` : steps;
  }
  const seg = sets.map((s) => s.segments[0]);
  if (m.tracking === "duration") {
    const secs = seg.map((g) => g.seconds ?? 0);
    return secs.every((s) => s === secs[0])
      ? `${sets.length} × ${formatDuration(secs[0])}`
      : `${sets.length} sets: ${secs.map(formatDuration).join(", ")}`;
  }
  const reps = seg.map((g) => g.reps ?? 0);
  const weights = seg.map((g) => g.weight);
  const sameWeight = weights.every((x) => x === weights[0]);
  const weightText = sameWeight ? w(weights[0]) : weights.map((x) => w(x)).join(" / ");
  const at = m.blank_weight ? "" : ` @ ${weightText}`;
  if (reps.every((r) => r === reps[0])) return `${sets.length} × ${reps[0]}${at}`;
  return `${sets.length} sets: ${reps.join(", ")}${at}`;
}
