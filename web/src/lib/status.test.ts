import { formatBytes, formatUptime } from "./status";

describe("formatUptime", () => {
  it("uses the two largest units", () => {
    expect(formatUptime(0)).toBe("0s");
    expect(formatUptime(45)).toBe("45s");
    expect(formatUptime(12 * 60 + 3)).toBe("12m");
    expect(formatUptime(3 * 3600 + 5 * 60)).toBe("3h 5m");
    expect(formatUptime(3 * 3600)).toBe("3h");
    expect(formatUptime(2 * 86400 + 4 * 3600 + 59)).toBe("2d 4h");
    expect(formatUptime(-5)).toBe("0s");
  });
});

describe("formatBytes", () => {
  it("scales", () => {
    expect(formatBytes(123)).toBe("123 B");
    expect(formatBytes(4096)).toBe("4.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(120 * 1024 * 1024)).toBe("120 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
  });
});
