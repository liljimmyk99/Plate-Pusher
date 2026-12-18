/**
 * Formatting for analytics. Every number arrives as an integer from the API
 * (hundredths of a pound, seconds, reps, volume); nothing here does float
 * arithmetic on weights beyond rounding a display value.
 */
import type { PersonalRecord, Variant, VariantStats } from "@/api";
import { formatDuration, formatPounds, formatWeight } from "./weight";

const thousands = new Intl.NumberFormat("en-US");
const monthDayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Volume (hundredths of a pound × reps) as whole pounds: 2430000 → "24,300 lb". */
export function formatVolume(volume: number): string {
  return `${thousands.format(Math.round(volume / 100))} lb`;
}

/** Volume without the unit, for chart axes: 2430000 → "24,300". */
export function formatVolumeShort(volume: number): string {
  const lb = Math.round(volume / 100);
  if (lb >= 100_000) return `${thousands.format(Math.round(lb / 1000))}k`;
  return thousands.format(lb);
}

export function formatCount(n: number): string {
  return thousands.format(n);
}

/** "2026-11-02" → "Nov 2". */
export function monthDay(date: string): string {
  return monthDayFmt.format(new Date(`${date}T00:00:00Z`));
}

/**
 * Change against an average as a whole percentage, e.g. "+12%" or "−8%";
 * null when there is nothing to compare with.
 */
export function changeLabel(value: number, average: number): string | null {
  if (average <= 0) return null;
  const pct = Math.round(((value - average) / average) * 100);
  if (pct === 0) return "Same as";
  return pct > 0 ? `+${pct}%` : `−${Math.abs(pct)}%`;
}

const KIND: Record<PersonalRecord["kind"], string> = {
  heaviest: "Heaviest",
  most_reps: "Most reps",
  best_e1rm: "Best est. 1RM",
};

/** "Heaviest", or "Least assistance" on an assisted exercise. */
export function prKindLabel(pr: PersonalRecord): string {
  if (pr.kind === "heaviest" && pr.load === "assisted") return "Least assistance";
  return KIND[pr.kind];
}

/** The PR's value: "225", "Assist 20", "12 reps @ 135". */
export function prValueLabel(pr: PersonalRecord): string {
  if (pr.kind === "most_reps") return `${pr.value} reps @ ${formatWeight(pr.weight ?? 0, pr.load)}`;
  if (pr.kind === "best_e1rm") return formatPounds(pr.value);
  return formatWeight(pr.value, pr.load);
}

/** The previous best in the same unit: "was 215". */
export function prPreviousLabel(pr: PersonalRecord): string {
  if (pr.kind === "most_reps") return `was ${pr.previous} reps`;
  if (pr.kind === "best_e1rm") return `was ${formatPounds(pr.previous)}`;
  return `was ${formatWeight(pr.previous, pr.load)}`;
}

/** "Bench Press · Incline · 3x10" (display name and scheme), or the display name alone for a variation-wide PR. */
export function prSubject(pr: PersonalRecord): string {
  return pr.variant_label ? `${pr.display_name} · ${pr.variant_label}` : pr.display_name;
}

/** The average of the values, or 0 for none. */
export function average(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

/** A variant's best: "Best 140 · est. 1RM 186", or the longest duration. */
export function bestLabel(v: Pick<Variant, "load">, s: VariantStats): string {
  if (s.best_seconds != null) return `Best ${formatDuration(s.best_seconds)}`;
  if (s.best_weight == null) return "";
  const best = `Best ${formatWeight(s.best_weight, v.load)}`;
  return s.best_e1rm != null ? `${best} · est. 1RM ${formatPounds(s.best_e1rm)}` : best;
}
