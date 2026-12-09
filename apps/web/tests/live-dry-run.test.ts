import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Moved from packages/core/tests/snapshot.test.ts (P2 carry-forward i): the core tests no longer read web files.
describe("live dry-run script (M4)", () => {
  it("the script snapshots instead of copying, cleans its temp dir, keeps the screenshot, and never runs live", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/live-dry-run.ts"), "utf8");
    expect(src).toMatch(/snapshotDb\(/);
    expect(src).not.toMatch(/copyFileSync\([^)]*app\.db/);
    expect(src).toMatch(/finally \{[\s\S]*fs\.rmSync\(tmp, \{ recursive: true, force: true \}\)/);
    expect(src).toMatch(/live-dry-run-\$\{Date\.now\(\)\}\.png/);
    expect(src).not.toMatch(/mode: "live"/);
  });

  it("loads the repo's .env and accepts every site the engine can fill, Workday included", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/live-dry-run.ts"), "utf8");
    expect(src.indexOf("loadEnvConfig(repoRoot()")).toBeGreaterThan(-1);
    expect(src.indexOf("loadEnvConfig(repoRoot()")).toBeLessThan(src.indexOf("const REAL_DATA"));
    expect(src).toMatch(/canAutoApply\(ref\.ats\)/);
    expect(src).toMatch(/detectApplySite\(url\)/);
    expect(src).not.toMatch(/Pass a Greenhouse\/Lever\/Ashby job URL/);
  });

  it("uses a fresh browser profile unless --app-browser asks for the app's own", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/live-dry-run.ts"), "utf8");
    expect(src).toContain('appBrowser ? path.join(realDir, "browser-profile") : path.join(tmpDir, "browser-profile")');
  });
});
