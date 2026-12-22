import { describe, expect, it } from "vitest";
import { routineShare, routineShareV2, workoutShare } from "@/test/shareFixtures";
import { decodeShareLine, detectShare, encodeShareLine, shareFileName, shareLines, shareText, ShareError } from "./share";

/**
 * Waits for a share to be read.
 * @param p - The read in progress.
 * @returns "ok", or the kind of ShareError it failed with.
 */
const kind = async (p: Promise<unknown>) => p.then(() => "ok", (e: ShareError) => e.kind);

describe("share line", () => {
  it("round trips to the same JSON", async () => {
    const s = routineShare();
    const line = await encodeShareLine(s);
    expect(line.startsWith("pp-share:v1:")).toBe(true);
    expect(line).not.toMatch(/[\s+/=]/);
    expect(await decodeShareLine(line)).toEqual(s);
  });

  it("is found in a whole pasted message", async () => {
    const text = await shareText(routineShare());
    expect(text).toContain("Push A · a Plate Pusher routine");
    expect(await detectShare(`Hey!\n${text}\n`)).toEqual(routineShare());
  });

  it("says when the line is cut off", async () => {
    const line = await encodeShareLine(routineShare());
    expect(await kind(decodeShareLine(line.slice(0, line.length - 40)))).toBe("cut_off");
    expect(await kind(decodeShareLine("pp-share:v1:@@@"))).toBe("cut_off");
    expect(new ShareError("cut_off").message).toBe("The share line is cut off. Ask the sender for the file instead.");
  });

  it("reads version 2 and refuses a newer version", async () => {
    const v2 = routineShareV2();
    const line = await encodeShareLine(v2);
    expect(line.startsWith("pp-share:v2:")).toBe(true);
    expect(await decodeShareLine(line)).toEqual(v2);
    expect(await kind(decodeShareLine("pp-share:v3:abc"))).toBe("newer");
    expect(await kind(detectShare(JSON.stringify({ ...routineShare(), version: 3 })))).toBe("newer");
  });

  it("stops after 1 MB of JSON", async () => {
    const big = routineShare();
    big.exercises[0].notes = "x".repeat(1024 * 1024 + 10);
    expect(await kind(decodeShareLine(await encodeShareLine(big)))).toBe("too_large");
  });

  it("leaves other text and JSON to the table import", async () => {
    expect(await detectShare("Name\tAmount\tWeight")).toBeNull();
    expect(await detectShare('{"a":1}')).toBeNull();
  });
});

describe("readable text", () => {
  it("lists routine items with the editor's labels", () => {
    expect(shareLines(routineShare()).slice(0, 5)).toEqual([
      "Push A · a Plate Pusher routine",
      "2 items · weights in lb",
      "",
      "1. Bench Press · Incline bench: 3 × 10 @ 135",
      "2. Cable Fly: 10 → 8 @ 40 → 30",
    ]);
  });
  it("reads version 2: an unnamed variation shows the exercise name alone", () => {
    expect(shareLines(routineShareV2()).slice(3, 5)).toEqual(["1. Bench Press · Incline bench: 3 × 10 @ 135", "2. Cable Fly: 10 → 8 @ 40 → 30"]);
    const ex = { ...routineShareV2(), kind: "exercise" as const, routine: null, exercises: [routineShareV2().exercises[1]] };
    expect(shareLines(ex)[3]).toBe("- Cable Fly: 10 → 8 @ 40 → 30");
  });
  it("lists logged sets for a workout", () => {
    expect(shareLines(workoutShare())).toContain("1. Bench Press · Incline bench: 135 × 10, 10, 9");
  });
  it("names the file", () => {
    expect(shareFileName(routineShare())).toBe("plate-pusher-routine-push-a.json");
  });
});
