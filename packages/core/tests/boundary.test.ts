import { describe, expect, it } from "vitest";
import path from "node:path";
import { ESLint } from "eslint";

const ROOT = path.resolve(import.meta.dirname, "../../..");

describe("core import boundary", () => {
  it("rejects next/* imports inside packages/core", async () => {
    const eslint = new ESLint({ cwd: ROOT, ignore: false });
    const [r] = await eslint.lintFiles([path.join(import.meta.dirname, "fixtures/boundary/bad-import.ts")]);
    expect(r.messages.map((m) => m.ruleId)).toContain("no-restricted-imports");
  });
  it("the real core source is clean", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const results = await eslint.lintFiles([path.join(ROOT, "packages/core/src")]);
    const hits = results.flatMap((r) => r.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => `${r.filePath}: ${m.message}`));
    expect(hits).toEqual([]);
  });
});
