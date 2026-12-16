import { PREFS_KEY, readPrefs, writePrefs } from "./prefs";

describe("prefs", () => {
  beforeEach(() => localStorage.clear());

  it("merges into the one prefs key", () => {
    writePrefs({ accent: "green" });
    writePrefs({ keepAwake: true });
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ accent: "green", keepAwake: true });
    expect(readPrefs()).toEqual({ accent: "green", keepAwake: true });
  });

  it("survives broken or blocked storage", () => {
    localStorage.setItem(PREFS_KEY, "[1,2]");
    expect(readPrefs()).toEqual({});
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readPrefs(blocked)).toEqual({});
    expect(() => writePrefs({ a: 1 }, blocked)).not.toThrow();
  });
});
