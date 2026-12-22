import { describe, expect, it } from "vitest";
import { inOrder, insertId, moveId } from "./order";

describe("moveId", () => {
  const ids = ["a", "b", "c", "d"];
  it("moves down, up and to either end", () => {
    expect(moveId(ids, "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveId(ids, "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveId(ids, "c", "a")).toEqual(["c", "a", "b", "d"]);
    expect(moveId(ids, "b", "d")).toEqual(["a", "c", "d", "b"]);
  });
  it("keeps every id when a hidden row sits between the visible ones", () => {
    // "b" is hidden: moving "a" below "c" passes it.
    expect(moveId(ids, "a", "c")).toHaveLength(4);
    expect(moveId(ids, "c", "a").filter((x) => x !== "b")).toEqual(["c", "a", "d"]);
  });
  it("ignores an unknown id", () => {
    expect(moveId(ids, "a", "x")).toBe(ids);
  });
});

it("insertId places before, after or last, never twice", () => {
  expect(insertId(["a", "b"], "n", "b", false)).toEqual(["a", "n", "b"]);
  expect(insertId(["a", "b"], "n", "b", true)).toEqual(["a", "b", "n"]);
  expect(insertId(["a", "b"], "n", null, false)).toEqual(["a", "b", "n"]);
  expect(insertId(["a", "b"], "a", "b", true)).toEqual(["b", "a"]);
});

it("inOrder sorts items by id without changing the input", () => {
  const items = [{ id: "a" }, { id: "b" }];
  expect(inOrder(items, ["b", "a"], (x) => x.id)).toEqual([{ id: "b" }, { id: "a" }]);
  expect(items[0].id).toBe("a");
});
