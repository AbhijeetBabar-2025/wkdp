import { describe, expect, it } from "vitest";
import path from "node:path";
import { ESLint } from "eslint";

// P2 carry-forward (e): the core may not reach Next.js, React or the web app, even through import() or require().
const ROOT = path.resolve(import.meta.dirname, "../../..");
const eslint = new ESLint({ cwd: ROOT });
const coreFile = path.join(ROOT, "packages/core/src/__boundary_probe.ts");
const boundaryErrors = async (code: string) => {
  const [r] = await eslint.lintText(code, { filePath: coreFile });
  return r.messages.filter((m) => m.ruleId === "no-restricted-imports" || m.ruleId === "no-restricted-syntax").map((m) => m.message);
};

describe("core lint boundary", () => {
  it.each([
    ['import { NextResponse } from "next/server";\nexport const x = NextResponse;\n'],
    ['export const load = () => import("next/headers");\n'],
    ['export const load = () => import("react");\n'],
    ['export const load = () => import("@/lib/session");\n'],
    ['export const load = () => import("../../../apps/web/lib/session");\n'],
    ['export const load = () => import("@offerward/web/lib/session");\n'],
    ['// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const r = require("next/server");\n'],
  ])("rejects %s", async (code) => {
    expect(await boundaryErrors(code)).toHaveLength(1);
  }, 60_000);

  it("allows the core's own and node imports", async () => {
    expect(await boundaryErrors('export const load = () => import("./gmail");\nexport const fs = () => import("node:fs");\nexport const n = () => import("nextgen-lib");\n')).toEqual([]);
  }, 60_000);
});
