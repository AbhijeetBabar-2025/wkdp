import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { repoRoot } from "../lib/root";

describe("repoRoot", () => {
  it("finds the workspace root from apps/web", () => {
    const root = repoRoot(path.resolve(import.meta.dirname, ".."));
    expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).workspaces).toBeTruthy();
    expect(fs.existsSync(path.join(root, "packages/core/package.json"))).toBe(true);
  });
  it("throws outside the repo", () => {
    expect(() => repoRoot(fs.mkdtempSync(path.join(os.tmpdir(), "jh-root-")))).toThrow(/Repo root not found/);
  });
});
