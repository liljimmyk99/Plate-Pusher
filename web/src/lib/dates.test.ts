import { lastDoneLabel, localToday, shortDate } from "./dates";

describe("dates", () => {
  it("uses the local date, not UTC", () => {
    expect(localToday(new Date(2026, 0, 2, 23, 59))).toBe("2026-01-02");
  });
  it("last done", () => {
    expect(lastDoneLabel(null)).toBe("never done");
    expect(lastDoneLabel("2026-11-28", "2026-11-28")).toBe("done today");
    expect(lastDoneLabel("2026-11-27", "2026-11-28")).toBe("done yesterday");
    expect(lastDoneLabel("2026-11-25", "2026-11-28")).toBe("done 3 days ago");
    expect(lastDoneLabel("2026-10-12", "2026-11-28")).toBe("done Oct 12");
    expect(lastDoneLabel("2025-12-30", "2026-01-02")).toBe("done 3 days ago");
  });
  it("short dates", () => {
    expect(shortDate(new Date(2026, 10, 2, 12).toISOString())).toBe("Nov 2");
    expect(shortDate(undefined)).toBe("");
  });
});
