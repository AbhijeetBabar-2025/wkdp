import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// P2 carry-forward (a): the core's public surface is an explicit list, so the desktop app can't
// reach internals and a new web import has to be exported on purpose.
const WEB = path.resolve(import.meta.dirname, "..");
const CORE = path.resolve(WEB, "../../packages/core");
const exportsMap: Record<string, string> = JSON.parse(fs.readFileSync(path.join(CORE, "package.json"), "utf8")).exports;
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.name === "node_modules" || e.name === ".next" ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

describe("@offerward/core exports", () => {
  it("lists every subpath explicitly (no wildcard)", () => {
    expect(Object.keys(exportsMap).filter((k) => k.includes("*"))).toEqual([]);
  });

  it("points every export at a file that exists", () => {
    expect(Object.values(exportsMap).filter((f) => !fs.existsSync(path.join(CORE, f)))).toEqual([]);
  });

  it("exports every subpath the web app imports", () => {
    const used = new Set<string>();
    for (const f of walk(WEB).filter((f) => /\.(ts|tsx|mts)$/.test(f))) {
      for (const m of fs.readFileSync(f, "utf8").matchAll(/@offerward\/core\/([\w/.-]+)/g)) used.add(`./${m[1]}`);
    }
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((s) => !(s in exportsMap)).sort()).toEqual([]);
  });

  it("ships only the seed helper from tests/ (used by npm run seed and demo)", () => {
    expect(Object.entries(exportsMap).filter(([, f]) => f.startsWith("./tests/"))).toEqual([["./testing/seed", "./tests/helpers/seed.ts"]]);
  });
});
