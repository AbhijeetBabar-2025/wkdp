import { beforeAll, describe, expect, inject, it } from "vitest";
import { execSync } from "node:child_process";
import data from "../../../../packages/core/tests/fixtures/dummy-data.json";

const BASE = inject("baseUrl");
const XSS_ID = inject("xssAppId");
const PAGES = ["/", "/profile", "/settings", "/drafts", "/applications/1", "/favorites", "/postings"];

const req = (path: string, init: RequestInit = {}) => fetch(BASE + path, { redirect: "manual", ...init });
let session = "";

beforeAll(async () => {
  const res = await req("/api/auth/local", { method: "POST" });
  session = res.headers.get("set-cookie")!.split(";")[0];
});

describe("authentication", () => {
  it.each(PAGES)("%s redirects to /login without a session", async (p) => {
    const res = await req(p);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toMatch(/\/login$/);
  });

  it.each(PAGES)("%s rejects a forged session cookie", async (p) => {
    const res = await req(p, { headers: { cookie: `jh_session=${data.malicious.tampered_cookie}` } });
    expect(res.status).toBe(307);
  });

  it("Gmail connect requires a session", async () => {
    const res = await req("/api/google/connect");
    expect(res.headers.get("location")).toMatch(/\/login$/);
  });

  it("session cookie is HttpOnly + SameSite=Lax", async () => {
    const res = await req("/api/auth/local", { method: "POST" });
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
  });

  it("local sign-in only accepts POST", async () => {
    expect((await req("/api/auth/local")).status).toBe(405);
  });

  it.each(PAGES)("%s works with a valid session", async (p) => {
    expect((await req(p, { headers: { cookie: session } })).status).toBe(200);
  });

  it("logout clears the session", async () => {
    // Sessions are server-side now: logout revokes the token, so use a throwaway session, not the shared one.
    const own = (await req("/api/auth/local", { method: "POST" })).headers.get("set-cookie")!.split(";")[0];
    const res = await req("/api/auth/logout", { method: "POST", headers: { cookie: own } });
    expect(res.headers.get("set-cookie")).toMatch(/jh_session=;/);
    expect((await req("/profile", { headers: { cookie: own } })).status).toBe(307);
  });
});

describe("OAuth CSRF protection", () => {
  it("LinkedIn callback rejects a missing/forged state", async () => {
    const res = await req("/api/auth/linkedin/callback?code=abc&state=forged");
    expect(res.headers.get("location")).toMatch(/error=bad_state/);
  });

  it("Google callback rejects a forged state", async () => {
    const res = await req("/api/google/callback?code=abc&state=forged", { headers: { cookie: session } });
    expect(res.headers.get("location")).toMatch(/error=bad_state/);
  });
});

describe("XSS in rendered pages", () => {
  it("escapes hostile company names on the board and detail page", async () => {
    for (const p of ["/", `/applications/${XSS_ID}`]) {
      const html = await (await req(p, { headers: { cookie: session } })).text();
      expect(html).not.toContain("<script>alert('xss')</script>");
      expect(html).toContain("&lt;script&gt;");
    }
  });

  it("never renders a javascript: URL as a link", async () => {
    const html = await (await req(`/applications/${XSS_ID}`, { headers: { cookie: session } })).text();
    expect(html).not.toMatch(/href="javascript:/i);
  });
});

describe("hardening", () => {
  it("sends security headers and hides the framework", async () => {
    const res = await req("/login");
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("unknown or non-numeric application ids are 404, not errors", async () => {
    for (const p of ["/applications/999999", "/applications/1%20OR%201=1", "/applications/..%2F..%2Fetc"]) {
      expect((await req(p, { headers: { cookie: session } })).status).toBe(404);
    }
  });

  it("dependency audit: no high or critical vulnerabilities in production deps", () => {
    const out = execSync("npm audit --omit=dev --json || true", { encoding: "utf8" });
    const v = JSON.parse(out).metadata.vulnerabilities;
    expect(v.high + v.critical).toBe(0);
  });
});

describe("screenshots", () => {
  it("require a session and reject path tricks", async () => {
    expect((await req("/api/screenshots/posting-1-run-1.png")).status).toBe(401);
    for (const bad of ["..%2F..%2Fapp.db", "x.db", "a%00.png"]) {
      expect((await req(`/api/screenshots/${bad}`, { headers: { cookie: session } })).status).toBe(404);
    }
  });
});
