import { formatDuration, formatPounds, formatWeight, parseDuration, parsePounds } from "./weight";

describe("weights", () => {
  it.each([
    [13500, "135"],
    [250, "2.5"],
    [1025, "10.25"],
    [0, "0"],
    [5, "0.05"],
  ])("formats %i as %s lb", (h, s) => expect(formatPounds(h)).toBe(s));

  it("formats by load type", () => {
    expect(formatWeight(13500, "weighted")).toBe("135");
    expect(formatWeight(0, "bodyweight")).toBe("BW");
    expect(formatWeight(2500, "bodyweight")).toBe("BW + 25");
    expect(formatWeight(500, "assisted")).toBe("Assist 5");
    expect(formatWeight(0, "assisted")).toBe("Unassisted");
  });

  it.each([
    ["135", 13500],
    [" 2.5 ", 250],
    ["10.25", 1025],
    ["0", 0],
    ["-5", null],
    ["2.555", null],
    ["abc", null],
    ["", null],
  ])("parses %j", (s, h) => expect(parsePounds(s)).toBe(h));

  it("round-trips without floats", () => {
    for (const h of [0, 5, 50, 250, 999, 13500, 99999]) expect(parsePounds(formatPounds(h))).toBe(h);
  });
});

describe("durations", () => {
  it("formats", () => {
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(90)).toBe("1:30");
  });
  it.each([
    ["45", 45],
    ["45s", 45],
    ["1:30", 90],
    ["0", null],
    ["1:75", null],
    ["x", null],
  ])("parses %j", (s, v) => expect(parseDuration(s)).toBe(v));
});
