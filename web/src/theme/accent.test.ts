import { PREFS_KEY } from "@/lib/prefs";
import { contrast } from "./color";
import {
  accentVars,
  applyAccent,
  DEFAULT_ACCENT,
  isAccent,
  saveAccent,
  savedAccent,
  textOn,
  visibleOnBackground,
} from "./accent";

describe("accent colour", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to orange with dark text", () => {
    expect(savedAccent()).toBe(DEFAULT_ACCENT);
    const v = accentVars("orange");
    expect(v["--primary"]).toBe("#FF7A1A");
    expect(v["--chart-1"]).toBe("#FF7A1A");
    expect(v["--primary-foreground"]).toBe("#1A0B00");
    expect(v["--info"]).toBe("#60A5FA");
  });

  it.each(["orange", "blue", "green", "red", "#7c3aed", "#ffff00", "#101010"] as const)(
    "%s keeps button text at 4.5:1 and the colour at 3:1 on the background",
    (accent) => {
      const v = accentVars(accent);
      expect(contrast(v["--primary-foreground"], v["--primary"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--primary"], "#0A0C10")).toBeGreaterThanOrEqual(3);
    },
  );

  it("picks white text on a dark custom colour and black on a light one", () => {
    expect(textOn("#1d4ed8")).toBe("#FFFFFF");
    expect(textOn("#fde047")).toBe("#1A0B00");
  });

  it("lightens a custom colour that would vanish on the background", () => {
    const out = visibleOnBackground("#1a1a40");
    expect(out).not.toBe("#1a1a40");
    expect(contrast(out, "#0A0C10")).toBeGreaterThanOrEqual(3);
  });

  it("moves information to teal with the Blue accent, so roles stay distinct", () => {
    expect(accentVars("blue")["--info"]).not.toBe(accentVars("blue")["--primary"]);
    expect(accentVars("blue")["--ring"]).toBe(accentVars("blue")["--info"]);
  });

  it("validates presets and 6-digit hex only", () => {
    expect(isAccent("green")).toBe(true);
    expect(isAccent("#A1B2C3")).toBe(true);
    for (const bad of ["purple", "#abc", "#abcdeg", "", null, 3]) expect(isAccent(bad)).toBe(false);
  });

  it("saves under the one prefs key, keeping other preferences", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ weightStep: 500 }));
    saveAccent("#123456");
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ weightStep: 500, accent: "#123456" });
    expect(savedAccent()).toBe("#123456");
  });

  it("ignores broken or invalid saved values", () => {
    localStorage.setItem(PREFS_KEY, "{not json");
    expect(savedAccent()).toBe(DEFAULT_ACCENT);
    localStorage.setItem(PREFS_KEY, JSON.stringify({ accent: "hotpink" }));
    expect(savedAccent()).toBe(DEFAULT_ACCENT);
  });

  it("sets the variables on the root element", () => {
    const root = document.createElement("html");
    applyAccent("red", root);
    expect(root.style.getPropertyValue("--primary")).toBe("#EF4444");
    expect(root.style.getPropertyValue("--chart-1")).toBe("#EF4444");
    expect(root.dataset.accent).toBe("red");
    applyAccent("#22aa88", root);
    expect(root.dataset.accent).toBe("custom");
  });
});
