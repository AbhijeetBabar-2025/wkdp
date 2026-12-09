/**
 * Security checks (unit level), driven by the `malicious` payloads in dummy-data.json.
 * HTTP-level checks against a running server live in tests/e2e/security-http.test.ts.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-sec-"));
  process.env.SESSION_SECRET = "x".repeat(32); // obviously fake, so secret scanners don't flag it
});

import data from "./fixtures/dummy-data.json";
import { all, get } from "../src/db";
import { safeUrl, headerSafe } from "../src/safe";
import { buildRaw } from "../src/gmail";
import { createApplication, getApplication, updateFields } from "../src/applications";
import { importFromFolder, saveResume, deleteResume, listResumes, sourceFolder } from "../src/resumes";

const CORE = path.resolve(import.meta.dirname, "..");
const bad = data.malicious;
const decode = (raw: string) => Buffer.from(raw, "base64url").toString();

describe("XSS", () => {
  it("only allows http(s) URLs into hrefs", () => {
    expect(safeUrl(bad.javascript_url)).toBeNull();
    expect(safeUrl(bad.data_url)).toBeNull();
    expect(safeUrl("  JavaScript:alert(1)")).toBeNull();
    expect(safeUrl("not a url")).toBeNull();
    expect(safeUrl("https://jobs.example.com/x?y=1")).toBe("https://jobs.example.com/x?y=1");
  });
});

describe("SQL injection", () => {
  it("stores hostile strings literally (parameterized queries)", () => {
    const id = createApplication({ company: bad.sql_injection_company, role: bad.xss_company, status: "applied", source: "manual" });
    expect(getApplication(id)!.company).toBe(bad.sql_injection_company);
    updateFields(id, { role: bad.sql_injection_company });
    expect(getApplication(id)!.role).toBe(bad.sql_injection_company);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM applications")!.n).toBeGreaterThan(0); // table still exists
  });

  it("db helpers only run one statement at a time (stacked queries are ignored)", () => {
    all("SELECT 1; DROP TABLE applications;");
    expect(get("SELECT name FROM sqlite_master WHERE name = 'applications'")).toBeTruthy();
  });
});

describe("email header injection", () => {
  it("strips CR/LF from To / Subject / threading headers", () => {
    const raw = decode(
      buildRaw({
        to: bad.header_injection_to,
        subject: data.emails.find((e) => e.id === "m-prompt-injection")!.subject,
        body: "hi",
        inReplyTo: "<a@b>\r\nBcc: x@y.com",
      }),
    );
    const headers = raw.split("\r\n\r\n")[0].split("\r\n");
    expect(headers.some((l) => /^bcc:/i.test(l))).toBe(false);
    expect(headers.filter((l) => /^to:/i.test(l))).toHaveLength(1);
    expect(headerSafe("a\r\nb\nc")).toBe("a b c");
  });
});

describe("file system", () => {
  let sourceBefore: string[];
  beforeAll(() => {
    sourceBefore = fs.readdirSync(sourceFolder()!);
  });

  it("folder import ignores path-traversal names", async () => {
    const r = await importFromFolder(bad.traversal_filenames);
    expect(r.imported).toBe(0);
    expect(listResumes().some((x) => /passwd|hosts|secret/.test(x.filename))).toBe(false);
  });

  it("uploads are confined to the data dir with a sanitized name", async () => {
    const id = await saveResume(bad.upload_filename, Buffer.from("resume text"));
    const r = listResumes().find((x) => x.id === id)!;
    expect(r.filename).not.toMatch(/[\\/<>|]/);
    expect(path.resolve(r.path).startsWith(path.resolve(process.env.JOB_HUNT_DATA!))).toBe(true);
    deleteResume(id);
    expect(fs.existsSync(r.path)).toBe(false);
  });

  it("rejects unsupported file types", async () => {
    await expect(saveResume("payload.exe", Buffer.from("MZ"))).rejects.toThrow(/Unsupported/);
    await expect(saveResume("x.html", Buffer.from("<script>"))).rejects.toThrow(/Unsupported/);
  });

  it("never modifies the user's Resumes folder", () => {
    expect(fs.readdirSync(sourceFolder()!)).toEqual(sourceBefore);
  });
});

describe("secrets & repo hygiene", () => {
  it(".env and data/ are git-ignored; .env.example is not", () => {
    const ignored = (p: string) => {
      try {
        execSync(`git check-ignore -q ${p}`, { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };
    expect(ignored(".env")).toBe(true);
    expect(ignored("data/app.db")).toBe(true);
    expect(ignored(".env.example")).toBe(false);
  });

  it("no secrets are hard-coded in source", () => {
    const files = execSync("git ls-files -co --exclude-standard src", { encoding: "utf8", cwd: CORE })
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThan(30); // guard against the scan silently covering nothing
    const pattern = /(sk-ant-[a-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|GOCSPX-[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY)/;
    for (const f of files) expect(fs.readFileSync(path.join(CORE, f), "utf8"), f).not.toMatch(pattern);
  });

  it("the only code path that sends email is sendPendingDraft", () => {
    const callers = execSync("grep -rln 'sendDraft(' src", { encoding: "utf8", cwd: CORE }).trim().split("\n").sort();
    expect(callers).toEqual(["src/drafts.ts", "src/gmail.ts"]);
    const src = fs.readFileSync(path.join(CORE, "src/drafts.ts"), "utf8");
    expect(src.match(/sendDraft\(/g)).toHaveLength(1);
    expect(src).toMatch(/export async function sendPendingDraft[\s\S]*?sendDraft\(/);
  });
});
