/**
 * The accent colour (root AGENTS.md §10, web/AGENTS.md "Accent colour"):
 * Orange (default), Blue, Green, Red or a custom 6-digit hex, kept per device
 * in localStorage under the one `prefs` key. It drives --primary and --chart-1,
 * with black or white text picked by contrast.
 *
 * Variables are set from script on document.documentElement (CSP: no inline
 * <style>). Settings → Accent colour changes it; this applies the saved choice.
 */
import { readPrefs, writePrefs } from "@/lib/prefs";
import { contrast, HEX_RE, lighten } from "./color";

export const ACCENTS = {
  orange: "#FF7A1A",
  blue: "#3B82F6",
  green: "#22C55E",
  red: "#EF4444",
} as const;

export type AccentName = keyof typeof ACCENTS;
/** A preset name or a custom "#rrggbb". */
export type Accent = AccentName | `#${string}`;

export const DEFAULT_ACCENT: AccentName = "orange";

const BACKGROUND = "#0A0C10";
const BLACK_TEXT = "#1A0B00";
const WHITE_TEXT = "#FFFFFF";
/** With the Blue accent, information moves to teal so the two roles stay distinct. */
const TEAL_INFO = "#2DD4BF";
const DEFAULT_INFO = "#60A5FA";

/**
 * Whether a value (from storage, say) is a usable accent.
 *
 * @param v - The value to check.
 * @returns True for a preset's name or a 6-digit hex.
 */
export function isAccent(v: unknown): v is Accent {
  return typeof v === "string" && (v in ACCENTS || HEX_RE.test(v));
}

/**
 * The hex value of an accent.
 *
 * @param accent - The accent.
 * @returns Its colour as "#rrggbb".
 */
export function accentHex(accent: Accent): string {
  return accent in ACCENTS ? ACCENTS[accent as AccentName] : accent;
}

/**
 * Black or white, whichever reads better on `hex`.
 *
 * @param hex - The background colour.
 * @returns The app's black or white text colour.
 */
export function textOn(hex: string): string {
  return contrast(BLACK_TEXT, hex) >= contrast(WHITE_TEXT, hex) ? BLACK_TEXT : WHITE_TEXT;
}

/**
 * The colour used for text, chart lines and focus against the dark background: a custom colour
 * under 3:1 is lightened until it reaches 3:1.
 *
 * @param hex - The accent's colour.
 * @returns The colour itself, or a lighter one.
 */
export function visibleOnBackground(hex: string): string {
  let out = hex;
  for (let step = 0.1; contrast(out, BACKGROUND) < 3 && step <= 1; step += 0.1) out = lighten(hex, step);
  return out;
}

export interface AccentVars {
  "--primary": string;
  "--primary-foreground": string;
  "--chart-1": string;
  "--info": string;
  "--ring": string;
  "--chart-2": string;
  "--link": string;
}

/**
 * The CSS variables an accent sets.
 *
 * @param accent - The accent.
 * @returns Each variable with its value.
 */
export function accentVars(accent: Accent): AccentVars {
  const hex = visibleOnBackground(accentHex(accent));
  const fg = textOn(hex);
  const info = accent === "blue" ? TEAL_INFO : DEFAULT_INFO;
  return {
    "--primary": hex,
    "--primary-foreground": fg,
    "--chart-1": hex,
    "--info": info,
    "--ring": info,
    "--chart-2": info,
    "--link": info,
  };
}

/**
 * The saved accent, or the default when nothing valid is saved.
 *
 * @param storage - Where to read it from; this device's `localStorage` by default.
 * @returns The accent.
 */
export function savedAccent(storage?: Storage): Accent {
  const a = readPrefs(storage).accent;
  return isAccent(a) ? a : DEFAULT_ACCENT;
}

/**
 * Saves the accent with the other per-device preferences.
 *
 * @param accent - The accent to save.
 * @param storage - Where to save it; this device's `localStorage` by default.
 */
export function saveAccent(accent: Accent, storage?: Storage): void {
  writePrefs({ accent }, storage);
}

/**
 * Applies an accent to the page. Red also marks the root so destructive actions switch to their
 * outlined style (data-accent="red").
 *
 * @param accent - The accent to apply.
 * @param root - The element that gets the variables; the document's root by default.
 */
export function applyAccent(accent: Accent, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(accentVars(accent))) root.style.setProperty(name, value);
  root.dataset.accent = accent in ACCENTS ? accent : "custom";
}
