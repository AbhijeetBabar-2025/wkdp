import path from "node:path";
import { describe, expect, it } from "vitest";
import { dataRootFor } from "../lib/dataRoot";

describe("dataRootFor", () => {
  it("uses JOB_HUNT_DATA when set, resolved to an absolute path", () => {
    expect(dataRootFor({ JOB_HUNT_DATA: "/some/dir" }, "/repo")).toBe("/some/dir");
    expect(path.isAbsolute(dataRootFor({ JOB_HUNT_DATA: "rel/dir" }, "/repo"))).toBe(true);
  });
  it("falls back to <repo>/data when unset or empty", () => {
    expect(dataRootFor({}, "/repo")).toBe(path.join("/repo", "data"));
    expect(dataRootFor({ JOB_HUNT_DATA: "" }, "/repo")).toBe(path.join("/repo", "data"));
    expect(dataRootFor({ JOB_HUNT_DATA: "  " }, "/repo")).toBe(path.join("/repo", "data"));
  });
});
