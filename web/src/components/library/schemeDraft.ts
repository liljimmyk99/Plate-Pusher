/**
 * A scheme being typed in (New scheme, Add variant): text fields until it is
 * turned into a request with `draftToScheme`, which converts every weight
 * to hundredths exactly and says what's missing.
 */
import type { Variant, VariantScheme, Variation } from "@/api";
import { formatPounds, parseDuration, parsePounds } from "@/lib/weight";

export interface StepDraft {
  reps: string;
  weight: string;
  /** This step runs to failure; its reps are ignored. */
  failure?: boolean;
}

export interface SchemeDraft {
  style: "straight" | "drop";
  sets: string;
  reps: string;
  weight: string;
  seconds: string;
  steps: StepDraft[];
  /** Straight sets to failure; reps and seconds are ignored. */
  failure?: boolean;
}

/**
 * A new scheme's starting point: 3 × 10 with no weight, 60 seconds, and three drop steps of 10, 8
 * and 6.
 *
 * @returns The draft.
 */
export function newDraft(): SchemeDraft {
  return {
    style: "straight",
    sets: "3",
    reps: "10",
    weight: "",
    seconds: "60",
    steps: [
      { reps: "10", weight: "" },
      { reps: "8", weight: "" },
      { reps: "6", weight: "" },
    ],
  };
}

/**
 * A draft with a variant's scheme and target, to start a similar one from.
 *
 * @param v - The variant.
 * @returns The draft.
 */
export function draftFromVariant(v: Variant): SchemeDraft {
  const d = newDraft();
  return {
    ...d,
    style: v.style,
    sets: String(v.sets),
    reps: v.reps != null ? String(v.reps) : d.reps,
    weight: v.target_weight != null ? formatPounds(v.target_weight) : "",
    seconds: v.target_seconds != null ? String(v.target_seconds) : d.seconds,
    failure: v.to_failure,
    steps: v.steps.length
      ? v.steps.map((s) => ({ reps: s.reps != null ? String(s.reps) : "", weight: formatPounds(s.target_weight), failure: !!s.to_failure }))
      : d.steps,
  };
}

/**
 * Reads a whole number of up to three digits.
 *
 * @param s - The text.
 * @param min - The smallest accepted.
 * @param max - The largest accepted.
 * @returns The number, or null when it is anything else.
 */
const int = (s: string, min: number, max: number): number | null => {
  if (!/^\d{1,3}$/.test(s.trim())) return null;
  const n = Number(s.trim());
  return n >= min && n <= max ? n : null;
};

/**
 * An empty weight means BW on a bodyweight exercise and Unassisted on an assisted one.
 *
 * @param s - The weight as typed.
 * @param load - The variation's load type.
 * @returns Hundredths of a pound, or null when it can't be read.
 */
const weightOf = (s: string, load: Variation["load"]): number | null =>
  s.trim() === "" && load !== "weighted" ? 0 : parsePounds(s);

export type DraftResult = { scheme: VariantScheme; problem?: undefined } | { scheme?: undefined; problem: string };

/**
 * Turns a draft into a `VariantScheme` for a variation, or says what's wrong.
 *
 * @param d - The draft.
 * @param variationId - The variation the scheme is for.
 * @param ex - That variation's tracking and load.
 * @returns The scheme, or the problem.
 */
export function draftToScheme(d: SchemeDraft, variationId: string, ex: Pick<Variation, "tracking" | "load">): DraftResult {
  const sets = int(d.sets, 1, 99);
  if (sets === null) return { problem: "Sets must be a whole number from 1 to 99." };
  if (ex.tracking === "duration") {
    if (d.failure) return { scheme: { variation_id: variationId, style: "straight", sets, to_failure: true } };
    const seconds = parseDuration(d.seconds);
    if (seconds === null || seconds > 86400) return { problem: "Enter a time, such as 45 or 1:30." };
    return { scheme: { variation_id: variationId, style: "straight", sets, target_seconds: seconds } };
  }
  if (d.style === "straight") {
    const reps = d.failure ? null : int(d.reps, 1, 999);
    if (!d.failure && reps === null) return { problem: "Reps must be a whole number from 1 to 999." };
    const weight = weightOf(d.weight, ex.load);
    if (weight === null) return { problem: "Enter the target weight in pounds, such as 135 or 2.5." };
    const count = reps === null ? { to_failure: true } : { reps };
    return { scheme: { variation_id: variationId, style: "straight", sets, ...count, target_weight: weight } };
  }
  if (d.steps.length < 2) return { problem: "A drop set needs at least two steps." };
  const steps = [];
  for (const [i, s] of d.steps.entries()) {
    const reps = s.failure ? null : int(s.reps, 1, 999);
    const weight = weightOf(s.weight, ex.load);
    if ((!s.failure && reps === null) || weight === null) return { problem: `Step ${i + 1} needs reps and a weight.` };
    steps.push({ reps, target_weight: weight, ...(s.failure ? { to_failure: true } : {}) });
  }
  return { scheme: { variation_id: variationId, style: "drop", sets, steps } };
}

/**
 * Quick fill: every step at the first step's reps, each lighter by a tenth of the first step's
 * weight (to the nearest 5 lb), never below 0.
 *
 * @param steps - The steps now.
 * @returns The filled steps; their weights are unchanged when the first can't be read.
 */
export function sameRepsLessWeight(steps: StepDraft[]): StepDraft[] {
  const first = parsePounds(steps[0]?.weight ?? "");
  return steps.map((s, i) => ({
    reps: steps[0].reps,
    failure: steps[0].failure,
    weight: first === null ? s.weight : formatPounds(Math.max(0, Math.round((first * (10 - i)) / 10 / 500) * 500)),
  }));
}

/**
 * Quick fill: every step at the first step's weight, two reps fewer each time, at least 1.
 *
 * @param steps - The steps now.
 * @returns The filled steps; their reps are unchanged when the first can't be read.
 */
export function sameWeightFewerReps(steps: StepDraft[]): StepDraft[] {
  const first = int(steps[0]?.reps ?? "", 1, 999);
  return steps.map((s, i) => ({
    failure: s.failure,
    weight: steps[0].weight,
    reps: first === null ? s.reps : String(Math.max(1, first - 2 * i)),
  }));
}
