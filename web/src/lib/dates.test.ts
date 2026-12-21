import { lastDoneLabel, localToday, shortDate, thisYearDate } from "./dates";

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

describe("week helpers", () => {
  it("finds Mondays and labels weeks, across a year boundary", async () => {
    const { weekStartOf, weekLabel, addDays, dowLabel, dayLabel, durationLabel } = await import("./dates");
    expect(weekStartOf("2026-01-04")).toBe("2025-12-29");
    expect(weekStartOf("2025-12-29")).toBe("2025-12-29");
    expect(addDays("2025-12-29", 6)).toBe("2026-01-04");
    expect(weekLabel("2026-11-23", "2026-11-29", "2026-11-28")).toBe("This week");
    expect(weekLabel("2026-11-16", "2026-11-22", "2026-11-28")).toBe("Last week");
    expect(weekLabel("2026-11-09", "2026-11-15", "2026-11-28")).toBe("Nov 9–15");
    expect(weekLabel("2025-12-29", "2026-01-04", "2026-11-28")).toBe("Dec 29–Jan 4");
    expect(dayLabel("2026-11-02", "2026-11-25")).toBe("Nov 2");
    expect(dayLabel("2025-11-02", "2026-11-25")).toBe("Nov 2, 2025");
    expect(dowLabel("2026-11-25")).toBe("Wed");
    expect(durationLabel("2026-11-25T10:00:00Z", "2026-11-25T10:52:10Z")).toBe("52 min");
  });
});

describe("thisYearDate", () => {
  it("puts a month and day in the device's current year", () => {
    expect(thisYearDate("03-12", new Date(2026, 11, 2))).toBe("2026-03-12");
    expect(thisYearDate("02-29", new Date(2028, 0, 1))).toBe("2028-02-29");
  });
  it("refuses days that don't exist this year and bad input", () => {
    expect(thisYearDate("02-29", new Date(2026, 0, 1))).toBeNull();
    expect(thisYearDate("13-01")).toBeNull();
    expect(thisYearDate("3/12")).toBeNull();
  });
});
