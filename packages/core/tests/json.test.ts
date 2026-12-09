import { describe, expect, it } from "vitest";
import { safeJson } from "../src/json";

describe("safeJson", () => {
  it("parses good input and falls back on bad", () => {
    expect(safeJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(safeJson("{oops", { x: 1 })).toEqual({ x: 1 });
    expect(safeJson(null, [])).toEqual([]);
    expect(safeJson("", "d")).toBe("d");
    expect(safeJson("null", { z: 1 })).toEqual({ z: 1 });
  });
});
