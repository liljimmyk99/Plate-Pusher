import { savedKeepAwake, savedWeightStep, saveKeepAwake, saveWeightStep } from "./loggingPrefs";
import { PREFS_KEY } from "./prefs";

describe("logging prefs", () => {
  it("defaults to 5 lb and screen awake", () => {
    expect(savedWeightStep()).toBe(500);
    expect(savedKeepAwake()).toBe(true);
  });
  it("saves alongside other prefs", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ accent: "blue" }));
    saveWeightStep(250);
    saveKeepAwake(false);
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ accent: "blue", weightStep: 250, keepAwake: false });
    expect(savedWeightStep()).toBe(250);
    expect(savedKeepAwake()).toBe(false);
  });
  it("ignores junk", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ weightStep: 7, keepAwake: "yes" }));
    expect(savedWeightStep()).toBe(500);
    expect(savedKeepAwake()).toBe(true);
  });
});
