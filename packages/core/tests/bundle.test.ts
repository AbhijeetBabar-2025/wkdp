import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// P2 carry-forward (b): the desktop main process bundles the core into CommonJS, where
// import.meta.url is empty, and passes dataDir, skillsDirs and resumeFolder itself. This builds
// that bundle and runs it in a child of the current runtime (Node here, Electron's Node in the
// core-on-electron CI job) with none of the JOB_HUNT_* environment the other tests rely on.
const ROOT = path.resolve(import.meta.dirname, "../../..");
// Under the repo's node_modules so the bundle's external packages resolve as they would in the app.
const OUT = path.join(ROOT, "node_modules", ".cache", "offerward-bundle-smoke", "core.cjs");

let tmp: string;
beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "core-bundle-"));
  const res = await build({
    entryPoints: [path.join(import.meta.dirname, "fixtures/bundle/entry.ts")],
    outfile: OUT,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    packages: "external",
    logLevel: "silent",
  });
  expect(res.errors).toEqual([]);
}, 60_000);

function runBundle(dataDir: string, skillsDir: string, resumeFolder: string, ...extra: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("JOB_HUNT_")));
  return spawnSync(process.execPath, [OUT, dataDir, skillsDir, resumeFolder, ...extra], {
    cwd: tmp,
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: 60_000,
  });
}

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(path.dirname(OUT), { recursive: true, force: true });
});

describe("the core as a CommonJS bundle", () => {
  it("runs with explicit paths and no JOB_HUNT_* environment", () => {
    const dataDir = path.join(tmp, "data");
    const skillsDir = path.join(tmp, "skills");
    const resumeFolder = path.join(tmp, "resumes");
    fs.mkdirSync(path.join(skillsDir, "smoke-skill"), { recursive: true });
    fs.writeFileSync(path.join(skillsDir, "smoke-skill", "SKILL.md"), "---\nname: smoke-skill\n---\nSmoke body\n");
    fs.mkdirSync(resumeFolder, { recursive: true });
    fs.writeFileSync(path.join(resumeFolder, "Me.pdf"), "");

    const run = runBundle(dataDir, skillsDir, resumeFolder);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const out = JSON.parse(run.stdout);
    expect(out).toMatchObject({
      email: "bundle@example.test",
      apps: ["Bundled Co"],
      skills: ["smoke-skill"],
      skillBody: "Smoke body",
      importable: ["Me.pdf"],
    });
    // Data landed in the explicit folder: the registry plus this account's own database.
    expect(fs.existsSync(path.join(dataDir, "accounts.db"))).toBe(true);
    expect(fs.readdirSync(path.join(dataDir, "users"))).toHaveLength(1);
  }, 90_000);

  it("names the missing configuration when a bundle is left on the path defaults", () => {
    const run = runBundle(path.join(tmp, "data-defaults"), path.join(tmp, "unused"), path.join(tmp, "unused"), "--defaults");
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("pass skillsDirs and resumeFolder to configureCore");
  }, 90_000);
});
