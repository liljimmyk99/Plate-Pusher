/**
 * Manual entry for an import row's cells (use case 12). The server is the one
 * parser of the import grammar: these builders only write grammar text from
 * form values ("3x10", "12>10>8", "3x60s", "135", "BW + 25", "5 pound assist",
 * "40>30>20"), and read back the simple forms so switching Text → Manual keeps
 * what was typed. Anything else stays a text edit.
 */
import { formatPounds, parsePounds, type LoadType } from "@/lib/weight";

export type AmountDraft =
  | { kind: "reps"; sets: string; reps: string; failure?: boolean }
  | { kind: "drop"; steps: string[] }
  | { kind: "timed"; sets: string; seconds: string; failure?: boolean };

export type WeightDraft = { load: LoadType; values: string[] };

/**
 * The manual Amount to start from: 3 × 10.
 *
 * @returns The draft.
 */
export const emptyAmount = (): AmountDraft => ({ kind: "reps", sets: "3", reps: "10" });
/**
 * The manual Weight to start from: weighted, still empty.
 *
 * @returns The draft.
 */
export const emptyWeight = (): WeightDraft => ({ load: "weighted", values: [""] });

/**
 * Trims a typed value.
 *
 * @param s - The text.
 * @returns The text without the spaces around it.
 */
const clean = (s: string) => s.trim();

/**
 * The Amount text for a draft.
 *
 * @param d - The draft.
 * @returns The grammar text, e.g. "3x10", "12>10>8" or "3x60s".
 */
export function amountText(d: AmountDraft): string {
  switch (d.kind) {
    case "reps":
      return `${clean(d.sets)}x${clean(d.reps)}${d.failure ? "F" : ""}`;
    case "timed":
      // "Fs" and "45sF": held to failure, without and with the seconds.
      if (d.failure && !clean(d.seconds)) return `${clean(d.sets)}xFs`;
      return `${clean(d.sets)}x${clean(d.seconds)}s${d.failure ? "F" : ""}`;
    case "drop":
      return d.steps.map(clean).join(">");
  }
}

/**
 * A draft for the simple Amount forms, or null when only text can say it.
 *
 * @param text - The cell's text.
 * @returns The draft, or null.
 */
export function readAmount(text: string): AmountDraft | null {
  // Every word for failure reads as "f", before "x" is looked for ("max" has one).
  const t = text.trim().toLowerCase().replace(/failure|amrap|max/g, "f").replace(/×/g, "x");
  let m = /^(\d+)\s*x\s*(\d+)\s*s\s*(f?)$/.exec(t);
  if (m) return { kind: "timed", sets: m[1], seconds: m[2], ...(m[3] ? { failure: true } : {}) };
  m = /^(\d+)\s*x\s*f\s*s$/.exec(t);
  if (m) return { kind: "timed", sets: m[1], seconds: "", failure: true };
  m = /^(\d+)\s*x\s*(\d*)\s*(f?)$/.exec(t);
  if (m && (m[2] || m[3])) return { kind: "reps", sets: m[1], reps: m[2], ...(m[3] ? { failure: true } : {}) };
  if (/^(\d+\s*f?|f)(\s*>\s*(\d+\s*f?|f))+$/.test(t)) return { kind: "drop", steps: t.split(">").map((s) => clean(s).replace(/\s+/g, "").toUpperCase()) };
  return null;
}

/**
 * Normalises a typed weight ("2.50" → "2.5"); leaves unreadable text as typed so the server names
 * the problem.
 *
 * @param v - The typed weight, in pounds.
 * @returns The text to write.
 */
function pounds(v: string): string {
  const h = parsePounds(v);
  return h === null ? clean(v) : formatPounds(h);
}

/**
 * The Weight text for a draft. Bodyweight and assisted take one value; weighted takes one per drop
 * step.
 *
 * @param d - The draft.
 * @returns The grammar text, e.g. "135", "BW + 25" or "5 pound assist".
 */
export function weightText(d: WeightDraft): string {
  const first = d.values[0] ?? "";
  switch (d.load) {
    case "bodyweight":
      return parsePounds(first) ? `BW + ${pounds(first)}` : "BW";
    case "assisted":
      return `${pounds(first) || "0"} pound assist`;
    default:
      return d.values.map(pounds).join(">");
  }
}

const NUM = String.raw`\d{1,5}(?:\.\d{1,2})?`;
const LB = String.raw`(?:\s*(?:lbs?|pounds?))?`;

/**
 * A draft for the simple Weight forms, or null when only text can say it.
 *
 * @param text - The cell's text.
 * @returns The draft, or null.
 */
export function readWeight(text: string): WeightDraft | null {
  const t = text.trim().toLowerCase();
  if (t === "bw") return { load: "bodyweight", values: [""] };
  let m = new RegExp(`^bw\\s*\\+\\s*(${NUM})${LB}$`).exec(t);
  if (m) return { load: "bodyweight", values: [m[1]] };
  m = new RegExp(`^(${NUM})${LB}\\s+assist$`).exec(t) ?? new RegExp(`^assist\\s+(${NUM})${LB}$`).exec(t);
  if (m) return { load: "assisted", values: [m[1]] };
  m = new RegExp(`^(${NUM})${LB}$`).exec(t);
  if (m) return { load: "weighted", values: [m[1]] };
  if (new RegExp(`^${NUM}(\\s*>\\s*${NUM})+$`).test(t)) return { load: "weighted", values: t.split(">").map(clean) };
  return null;
}

/**
 * Fits a weighted draft to the number of drop steps (one value otherwise), keeping what was typed.
 * A new value starts as the last one.
 *
 * @param d - The weight draft.
 * @param amount - The amount draft, or null when it is text.
 * @returns The draft, the same object when it already fits.
 */
export function fitWeight(d: WeightDraft, amount: AmountDraft | null): WeightDraft {
  const n = d.load === "weighted" && amount?.kind === "drop" ? amount.steps.length : 1;
  if (d.values.length === n) return d;
  const values = Array.from({ length: n }, (_, i) => d.values[i] ?? d.values[d.values.length - 1] ?? "");
  return { ...d, values };
}

/**
 * A superset row (" + ", the word "superset", or ";"-separated values) is edited as text only.
 *
 * @param name - The Name cell.
 * @param amount - The Amount cell.
 * @param weight - The Weight cell.
 * @returns True for a superset row.
 */
export function isSupersetText(name: string, amount: string, weight: string): boolean {
  return /\s\+\s/.test(name) || /\bsuperset\b/i.test(name) || amount.includes(";") || weight.includes(";");
}
