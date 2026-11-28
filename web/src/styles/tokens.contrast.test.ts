/**
 * Contrast of every colour pair the Forge theme promises (web/AGENTS.md, Quality):
 * text 4.5:1; focus rings, chart lines and control borders 3:1.
 * Reads the literal hex values from tokens.css, so a changed token is checked here.
 */
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { contrast } from "@/theme/color";

// Read from disk: Vitest runs with `css: false`, which empties CSS imports.
const tokensCss = readFileSync(resolve(process.cwd(), "src/styles/tokens.css"), "utf8");

const palette: Record<string, string> = {};
for (const [, name, hex] of tokensCss.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)) palette[name] = hex;

/** [foreground, background] token names. */
const TEXT: [string, string][] = [
  ["foreground", "background"],
  ["foreground", "card"],
  ["foreground", "muted"],
  ["foreground", "accent"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["primary-foreground", "primary"],
  ["destructive-foreground", "destructive"],
  ["destructive-foreground", "destructive-hover"],
  ["success-foreground", "success"],
  ["success-foreground", "success-hover"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-foreground", "sidebar-accent"],
  ["sidebar-muted-foreground", "sidebar"],
  ["sidebar-muted-foreground", "sidebar-hover"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["on-brand", "brand"],
  ["danger-alert-text", "danger-alert-bg"],
  ["danger-alert-text", "card"],
  ["success-alert-text", "success-alert-bg"],
  ["info-alert-text", "info-alert-bg"],
  ["selected-foreground", "selected"],
  ["toast-foreground", "toast"],
  ["link", "card"],
  ["link", "background"],
  ["link-hover", "card"],
  ["info", "card"],
  ["drop-text", "drop-bg"],
  ["superset-text", "superset-bg"],
  ["primary", "background"], // orange numbers and labels on the page
  ["primary", "card"],
];

/** Focus rings, chart lines and borders that must be seen against what they sit on. */
const NON_TEXT: [string, string][] = [
  ["ring", "card"],
  ["ring", "background"],
  ["danger-alert-line", "card"],
  ["brand", "sidebar"],
  ["brand-dot", "sidebar"],
  ...[1, 2, 3, 5].map((n): [string, string] => [`chart-${n}`, "card"]),
];

describe("Forge tokens", () => {
  it.each(TEXT)("%s on %s is at least 4.5:1", (fg, bg) => {
    expect(palette[fg], fg).toBeDefined();
    expect(palette[bg], bg).toBeDefined();
    expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT)("%s against %s is at least 3:1", (fg, bg) => {
    expect(palette[fg], fg).toBeDefined();
    expect(palette[bg], bg).toBeDefined();
    expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(3);
  });

  it("matches the Forge values in web/AGENTS.md", () => {
    expect(palette).toMatchObject({
      background: "#0a0c10", foreground: "#eceef2", card: "#11141a", popover: "#171b23",
      primary: "#ff7a1a", "primary-foreground": "#1a0b00", secondary: "#2563eb",
      "muted-foreground": "#949cae", accent: "#1c212b", destructive: "#f2555a",
      border: "#242a36", input: "#2e3543", ring: "#60a5fa", sidebar: "#0d1015",
      "chart-1": "#ff7a1a", "chart-2": "#60a5fa", "chart-3": "#fdba74", "chart-4": "#1d4ed8", "chart-5": "#94a3b8",
    });
  });

  it("has no light theme", () => {
    expect(tokensCss).not.toMatch(/\.dark|data-theme|prefers-color-scheme/);
  });
});
