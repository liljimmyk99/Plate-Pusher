/**
 * Weights are integer hundredths of a pound everywhere (root AGENTS.md §5;
 * web/AGENTS.md "Weights"). This is the one place that formats and parses
 * them. Never do arithmetic on floats or formatted strings.
 */
import type { Schemas } from "@/api";

export type LoadType = Schemas["Load"];

/**
 * 13500 → "135", 250 → "2.5", 1025 → "10.25".
 *
 * @param hundredths - The weight, in hundredths of a pound.
 * @returns The number as text, without a unit.
 */
export function formatPounds(hundredths: number): string {
  const whole = Math.trunc(hundredths / 100);
  const frac = Math.abs(hundredths % 100);
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/**
 * What a weight means for a variation's load type: "135", "BW + 25", "Assist 5". Zero reads "BW" or
 * "Unassisted".
 *
 * @param hundredths - The weight, in hundredths of a pound.
 * @param load - The load type.
 * @returns The label.
 */
export function formatWeight(hundredths: number, load: LoadType): string {
  switch (load) {
    case "bodyweight":
      return hundredths === 0 ? "BW" : `BW + ${formatPounds(hundredths)}`;
    case "assisted":
      return hundredths === 0 ? "Unassisted" : `Assist ${formatPounds(hundredths)}`;
    default:
      return formatPounds(hundredths);
  }
}

const POUNDS_RE = /^(\d{1,5})(?:\.(\d{1,2}))?$/;

/**
 * "135" → 13500, "2.5" → 250, "10.25" → 1025; null for anything else (negative, 3 decimals, text).
 *
 * @param text - The weight as typed.
 * @returns Hundredths of a pound, or null.
 */
export function parsePounds(text: string): number | null {
  const m = POUNDS_RE.exec(text.trim());
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(2, "0");
  return Number(m[1]) * 100 + Number(frac);
}

/**
 * 45 → "45s", 60 → "60s", 90 → "1:30", 3600 → "60:00".
 *
 * @param seconds - The duration in whole seconds.
 * @returns The label.
 */
export function formatDuration(seconds: number): string {
  if (seconds <= 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * "45", "45s" or "1:30" → seconds; null for anything else.
 *
 * @param text - The duration as typed.
 * @returns Whole seconds; null too for zero.
 */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  let m = /^(\d{1,5})s?$/.exec(t);
  if (m) return Number(m[1]) || null;
  m = /^(\d{1,4}):([0-5]\d)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]) || null;
  return null;
}

/** The hint under each load type in forms (web/AGENTS.md "New exercise"). */
export const LOAD_HINTS: Record<LoadType, string> = {
  weighted: "The weight you lift",
  bodyweight: "Weight added to you",
  assisted: "Assistance — less is better",
};

export const LOAD_LABELS: Record<LoadType, string> = {
  weighted: "Weighted",
  bodyweight: "Bodyweight",
  assisted: "Assisted",
};

/**
 * The label for a target weight field for a load type.
 *
 * @param load - The load type.
 * @returns The label.
 */
export function weightFieldLabel(load: LoadType): string {
  if (load === "bodyweight") return "Added lb";
  if (load === "assisted") return "Assist lb";
  return "Target lb";
}
