import { describe, expect, it } from "vitest";
import { loadSkill } from "../src/skills";

describe("loadSkill", () => {
  it("loads a vendored skill", () => {
    expect(loadSkill("resume-tailor").length).toBeGreaterThan(100);
  });
  it("rejects path traversal and odd names", () => {
    for (const n of ["../x", "a/b", "..", "", "Resume-Tailor", "x\0"]) expect(() => loadSkill(n)).toThrow(/not found/);
  });
  it("still throws for a missing but well-formed name", () => {
    expect(() => loadSkill("no-such-skill")).toThrow(/not found/);
  });
});
