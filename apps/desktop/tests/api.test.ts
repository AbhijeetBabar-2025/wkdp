import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { configureCore } from "@offerward/core/config";
import { withAccount } from "@offerward/core/account";
import { getPosting, setPostingState, upsertPosting } from "@offerward/core/discovery/postings";
import { getPref } from "@offerward/core/engine/prefs";
import { run } from "@offerward/core/db";
import { callApi, createApi } from "../src/main/api";
import { localAccount, LOCAL_EMAIL } from "../src/main/local";
import { google } from "googleapis";
import { SECRET_NAMES, Store, type DesktopSecret, type Encryptor } from "../src/main/store";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "wu-api-"));
const enc: Encryptor = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() };
const store = new Store(home, enc);
configureCore({
  dataDir: path.join(home, "data"), skillsDirs: [], resumeFolder: null,
  secrets: { get: (n) => (SECRET_NAMES.includes(n as DesktopSecret) ? store.secret(n as DesktopSecret) : undefined) },
  settings: { get: (n) => (n === "AI_PROVIDER" || n === "LMSTUDIO_URL" || n === "LMSTUDIO_MODEL" ? store.setting(n) : undefined) },
});
const picked = vi.fn<() => Promise<{ filename: string; buf: Buffer } | null>>();
const opened = vi.fn();
const licenses = vi.fn(async () => "");
let account: ReturnType<typeof localAccount>;
let api: ReturnType<typeof createApi>;
const call = (name: string, arg?: unknown) => callApi(api, account, name, arg);
const add = (t: string) => withAccount(account, () =>
  upsertPosting({ source: "favorite", sourceRef: `d:${t}`, company: "Acme", title: t, location: null, remote: true, url: "https://job-boards.greenhouse.io/x/jobs/1", applyUrl: `https://job-boards.greenhouse.io/x/jobs/${t}`, ats: "greenhouse", board: "x", atsJobId: t, description: "secret JD text", postedAt: null }).id);

beforeAll(() => {
  account = localAccount();
  api = createApi({ store, account: () => account, pickResumeFile: picked, openExternal: opened, openLicenses: licenses });
});

describe("the desktop's local account", () => {
  it("is created once, in the app's own data folder, with a profile row", () => {
    expect(localAccount()).toMatchObject({ id: account.id, email: LOCAL_EMAIL, folder: "guest" });
    expect(fs.existsSync(path.join(home, "data", "guest", "app.db"))).toBe(true);
  });
});

describe("named calls", () => {
  it("refuses unknown names, including inherited ones", async () => {
    expect(await call("dropTables")).toEqual({ ok: false, message: "Unknown request." });
    expect(await call("constructor")).toEqual({ ok: false, message: "Unknown request." });
    expect(await call("__proto__")).toEqual({ ok: false, message: "Unknown request." });
  });

  it("status reports first-run setup as not done until AI, a resume and the essential answers exist", async () => {
    const r = await call("status");
    expect(r).toMatchObject({ ok: true, data: { setupDone: false, aiReady: false, hasResume: false, paused: false } });
    expect((r as { data: { missing: string[] } }).data.missing).toContain("Email"); // labels, as on the Answers screen
  });

  it("setup: a key saved through the store reaches the core, and the window only learns it is set", async () => {
    expect(await call("saveSecret", { name: "GOOGLE_CLIENT_SECRET", value: "x" })).toMatchObject({ ok: false });
    expect(await call("saveSecret", { name: "ANTHROPIC_API_KEY", value: "sk-ant-desktop-test" })).toMatchObject({ ok: true });
    const r = await call("setup");
    expect(JSON.stringify(r)).not.toContain("sk-ant-desktop-test");
    expect(r).toMatchObject({ ok: true, data: { aiReady: true, secrets: { ANTHROPIC_API_KEY: true }, provider: "claude" } });
    expect(await call("saveSettings", { AI_PROVIDER: "gpt" })).toMatchObject({ ok: false, message: expect.stringMatching(/claude or lmstudio/) });
  });

  it("setup says what was found on this Mac, and Check this Mac again looks again", async () => {
    // Looking is off in tests (OFFERWARD_LOCAL_AI=off, no `ant` profile), so nothing is found and no request is made.
    expect(await call("setup")).toMatchObject({ ok: true, data: { found: { local: null, claudeSignIn: false } } });
    expect(await call("recheckAi")).toEqual({ ok: true, data: expect.stringMatching(/^Nothing found on this Mac\. Start LM Studio or Ollama/) });
  });

  it("adds a picked resume as the default, and a cancelled dialog changes nothing", async () => {
    picked.mockResolvedValueOnce(null);
    expect(await call("pickResume")).toEqual({ ok: true, data: null });
    picked.mockResolvedValueOnce({ filename: "Resume.txt", buf: Buffer.from("Senior engineer. Python.") });
    expect(await call("pickResume")).toEqual({ ok: true, data: "Added Resume.txt as your default resume." });
    picked.mockResolvedValueOnce({ filename: "photo.png", buf: Buffer.from("x") });
    expect(await call("pickResume")).toMatchObject({ ok: false, message: expect.stringMatching(/Unsupported/) });
    const r = (await call("setup")) as { data: { resumes: { isDefault: boolean }[] } };
    expect(r.data.resumes).toEqual([expect.objectContaining({ filename: "Resume.txt", isDefault: true })]);
  });

  it("answers and preferences save through the shared core actions", async () => {
    await call("saveAnswers", { email: "me@example.test", nonsense: "x" });
    const a = (await call("answers")) as { data: { values: Record<string, string> } };
    expect(a.data.values.email).toBe("me@example.test");
    expect(await call("savePrefs", { titles: "AI engineer", daily_cap: "4" })).toMatchObject({ ok: true });
    expect(withAccount(account, () => [getPref("titles"), getPref("daily_cap"), getPref("remote_ok")])).toEqual(["AI engineer", "4", "0"]);
    expect(await call("saveAiCap", { value: "-3" })).toMatchObject({ ok: false });
    expect(await call("saveAiCap", { value: "20" })).toEqual({ ok: true, data: "Limit saved: $20.00 a month." });
    expect(await call("saveSources", { feeds: ["remotive", "made-up"], discoverCompanies: true })).toMatchObject({ ok: true });
    expect(withAccount(account, () => [getPref("feeds"), getPref("discover_companies")])).toEqual(["remotive", "1"]);
  });

  it("lists postings without their descriptions, and filters by a known state only", async () => {
    const id = add("p1");
    const r = (await call("postings", {})) as { data: Record<string, unknown>[] };
    expect(r.data.find((p) => p.id === id)).toMatchObject({ title: "p1", canApply: true, link: "https://job-boards.greenhouse.io/x/jobs/1" });
    expect(JSON.stringify(r)).not.toContain("secret JD text");
    expect(((await call("postings", { state: "'; DROP TABLE postings; --" })) as { data: unknown[] }).data.length).toBeGreaterThan(0);
  });

  it("posting actions keep the core's guards: a possibly-submitted run is never re-queued", async () => {
    const id = add("p2");
    withAccount(account, () => {
      run("INSERT INTO apply_runs(posting_id, mode, started_at, result) VALUES(?, 'live', ?, 'check_manually')", id, new Date().toISOString());
      setPostingState(id, "check_manually", "Not sure it went through");
    });
    expect(((await call("needsYou")) as { data: { id: number }[] }).data.map((p) => p.id)).toContain(id);
    expect(await call("queue", { id, live: true })).toMatchObject({ ok: false });
    expect(await call("skip", { id })).toMatchObject({ ok: false });
    expect(await call("dismiss", { id })).toEqual({ ok: true, data: null });
    expect(withAccount(account, () => getPosting(id)!.state)).toBe("skipped");
    expect(await call("queue", { id: "1 OR 1=1" })).toMatchObject({ ok: false });
  });

  it("pauses and ends the dry run", async () => {
    await call("setPaused", { paused: true });
    expect(((await call("status")) as { data: { paused: boolean } }).data.paused).toBe(true);
    await call("setPaused", { paused: "yes" }); // only a real true pauses
    expect(((await call("status")) as { data: { paused: boolean } }).data.paused).toBe(false);
    await call("endDryRun");
    expect(((await call("status")) as { data: { dryRun: boolean } }).data.dryRun).toBe(false);
  });

  it("opens only https links in the system browser", async () => {
    expect(await call("openLink", { url: "file:///etc/passwd" })).toMatchObject({ ok: false });
    expect(await call("openLink", { url: "javascript:alert(1)" })).toMatchObject({ ok: false });
    expect(await call("openLink", { url: "http://example.com" })).toMatchObject({ ok: false });
    expect(await call("openLink", { url: "https://example.com/job" })).toEqual({ ok: true, data: null });
    expect(opened).toHaveBeenCalledExactlyOnceWith("https://example.com/job");
  });

  it("a failing call answers with a message instead of throwing across the bridge", async () => {
    const broken = { ...api, status: async () => { throw new Error("disk full"); } };
    expect(await callApi(broken, account, "status", undefined)).toEqual({ ok: false, message: "That didn't work: disk full" });
  });
});

describe("Gmail", () => {
  it("starts unconfigured, and checks the Google client before saving it", async () => {
    expect(await call("gmail")).toEqual({ ok: true, data: { configured: false, account: null, lastSync: null, connecting: false } });
    expect(await call("connectGmail")).toMatchObject({ ok: false, message: expect.stringMatching(/client ID/) });
    expect(await call("saveGoogleClient", { clientId: "not-a-client", clientSecret: "s" })).toMatchObject({ ok: false, message: expect.stringMatching(/googleusercontent/) });
    expect(await call("saveGoogleClient", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "" })).toMatchObject({ ok: false, message: expect.stringMatching(/both/) });
    expect(await call("saveSecret", { name: "GOOGLE_CLIENT_ID", value: "x" })).toMatchObject({ ok: false }); // only through saveGoogleClient
    expect(await call("saveGoogleClient", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "GOCSPX-test" })).toMatchObject({ ok: true });
    const r = await call("gmail");
    expect(r).toMatchObject({ ok: true, data: { configured: true, account: null } });
    expect(JSON.stringify(await call("setup"))).not.toContain("GOCSPX-test");
  });

  it("connects through the loopback sign-in: opens Google, takes the code back, saves the account", async () => {
    const getToken = vi.spyOn(google.auth.OAuth2.prototype, "getToken").mockImplementation(async () => ({ tokens: { access_token: "a", refresh_token: "r", expiry_date: 1 }, res: null }) as never);
    const gmail = vi.spyOn(google, "gmail").mockReturnValue({ users: { getProfile: async () => ({ data: { emailAddress: "me@example.test" } }) } } as never);
    opened.mockReset();
    const done = call("connectGmail");
    while (!opened.mock.calls.length) await new Promise((r) => setTimeout(r, 5));
    const auth = new URL(opened.mock.calls[0][0] as string);
    expect(auth.hostname).toBe("accounts.google.com");
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    expect(await call("connectGmail")).toMatchObject({ ok: false, message: expect.stringMatching(/already waiting/) });
    expect(await call("gmail")).toMatchObject({ data: { connecting: true } });
    const back = await fetch(`${auth.searchParams.get("redirect_uri")}?state=${auth.searchParams.get("state")}&code=c1`);
    expect(back.status).toBe(200);
    expect(await done).toMatchObject({ ok: true, data: expect.stringMatching(/me@example.test/) });
    expect(getToken).toHaveBeenCalledWith(expect.objectContaining({ code: "c1", codeVerifier: expect.any(String) }));
    expect(await call("gmail")).toMatchObject({ data: { account: "me@example.test", connecting: false } });
    gmail.mockRestore();
    getToken.mockRestore();
  });

  it("disconnects, and won't sync without a connection", async () => {
    expect(await call("disconnectGmail")).toMatchObject({ ok: true });
    expect(await call("gmail")).toMatchObject({ data: { account: null, configured: true } });
    expect(await call("syncInbox")).toMatchObject({ ok: false, message: "Connect Gmail first." });
  });
});

describe("the usage agreement and history", () => {
  it("starts unaccepted, refuses a stale version, then accepts the current one", async () => {
    expect(await call("status")).toMatchObject({ data: { termsAccepted: false } });
    const t = (await call("terms")) as { ok: true; data: { version: string; points: string[]; accepted: boolean } };
    expect(t.data.accepted).toBe(false);
    expect(t.data.points.length).toBeGreaterThan(3);
    expect(await call("acceptTerms", { version: "1999-01-01" })).toMatchObject({ ok: false });
    expect(await call("savePrefs", { terms_accepted: t.data.version })).toMatchObject({ ok: true });
    expect(await call("status")).toMatchObject({ data: { termsAccepted: false } }); // not through the preferences form
    expect(await call("acceptTerms", { version: t.data.version })).toMatchObject({ ok: true });
    expect(await call("status")).toMatchObject({ data: { termsAccepted: true } });
    expect((await call("prefs") as { data: { values: Record<string, string> } }).data.values).not.toHaveProperty("terms_accepted");
  });

  it("history lists runs with their site, and nothing about the form's contents", async () => {
    const id = add("History Engineer");
    withAccount(account, () => run("INSERT INTO apply_runs(posting_id, started_at, mode, result, fields_json) VALUES(?, ?, 'dry_run', 'dry_run_ok', '{\"ssn\":\"x\"}')", id, new Date().toISOString()));
    const r = (await call("history")) as { ok: true; data: Array<Record<string, unknown>> };
    expect(r.data[0]).toMatchObject({ postingId: id, title: "History Engineer", site: "greenhouse.io", mode: "dry_run", result: "dry_run_ok" });
    expect(JSON.stringify(r.data)).not.toContain("ssn");
  });

  it("the site limit is a preference the window can set", async () => {
    expect(await call("savePrefs", { site_hourly_cap: "3" })).toMatchObject({ ok: true });
    expect((await call("prefs") as { data: { values: Record<string, string> } }).data.values.site_hourly_cap).toBe("3");
  });
});

describe("open-source licenses", () => {
  it("opens the bundled license list, and reports when the system can't", async () => {
    expect(await call("openLicenses")).toEqual({ ok: true, data: null });
    licenses.mockResolvedValueOnce("No application knows how to open this file");
    expect(await call("openLicenses")).toMatchObject({ ok: false, message: expect.stringMatching(/No application/) });
  });
});
