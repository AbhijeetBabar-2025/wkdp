/**
 * Web-only security checks, split out of the core security test.
 * Core checks live in packages/core/tests/security.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { serverActionProblems } from "./scan";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-secweb-"));
});

// next/headers is only needed by the cookie helpers we don't call here.
vi.mock("next/headers", () => ({ cookies: vi.fn() }));

import data from "../../../packages/core/tests/fixtures/dummy-data.json";
import { Markdown } from "@/components/Markdown";

const bad = data.malicious;

describe("session cookies", () => {
  // Token creation, hashing, expiry and revocation are tested against accounts.db in the core tests.
  const session = fs.readFileSync(path.resolve(import.meta.dirname, "../lib/session.ts"), "utf8");
  it("the session cookie is an opaque, httpOnly token validated against accounts.db", () => {
    expect(session).toContain('SESSION_COOKIE = "jh_session"');
    expect(session).toMatch(/httpOnly: true/);
    expect(session).toMatch(/accountForSession\(/);
    expect(session).not.toMatch(/createHmac|SESSION_SECRET/);
  });
});

describe("XSS", () => {
  it("AI markdown output can't inject HTML or javascript: links", () => {
    // eslint-disable-next-line react/no-children-prop
    const html = renderToStaticMarkup(createElement(Markdown, { children: bad.xss_markdown }));
    expect(html).not.toMatch(/<img/i); // raw HTML is escaped to inert text
    expect(html).toContain("&lt;img");
    expect(html).not.toMatch(/href="javascript:/i); // unsafe link targets are emptied
  });
});

describe("web repo hygiene", () => {
  const WEB = path.resolve(import.meta.dirname, "..");
  const src = (rel: string) => fs.readFileSync(path.join(WEB, rel), "utf8");
  const webSources = () =>
    execSync("git ls-files -co --exclude-standard app components lib instrumentation.ts", { cwd: WEB, encoding: "utf8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f));

  it("engine actions never apply directly", () => {
    expect(src("app/engine-actions.ts")).not.toMatch(/applyPosting|drainQueue|engineTick/);
  });

  it("web code contains no secrets", () => {
    // Web-side half of the repo-hygiene scan (the core half lives in the core security test).
    const files = webSources();
    expect(files.length).toBeGreaterThan(20); // guard against the scan silently covering nothing
    expect(files).toContain("lib/session.ts");
    const pattern = /(sk-ant-[a-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|GOCSPX-[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY)/;
    for (const f of files) expect(src(f), f).not.toMatch(pattern);
  });

  it("web code never calls sendDraft", () => {
    const files = webSources();
    expect(files.length).toBeGreaterThan(20); // a missing directory must not make this pass vacuously
    expect(files.filter((f) => /sendDraft\(/.test(src(f)))).toEqual([]);
  });

  it("every server action runs inside scoped() (which checks the session)", () => {
    for (const file of ["app/actions.ts", "app/engine-actions.ts"]) {
      expect(src(file).match(/^export /gm)?.length ?? 0, file).toBeGreaterThan(file.includes("engine") ? 11 : 15);
      expect(serverActionProblems(src(file)), file).toEqual([]);
    }
  });
});
