import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// I4: a stop (last sign-out) requested mid-tick returns promptly instead of waiting out the whole batch.
const m = vi.hoisted(() => ({ getMessage: vi.fn(), searchIds: vi.fn(), classifyEmail: vi.fn(), matchPosting: vi.fn(), applyPosting: vi.fn(), listBoardJobs: vi.fn() }));
vi.mock("../src/llm", async (orig) => ({ ...(await orig<typeof import("../src/llm")>()), aiReady: async () => true }));
vi.mock("../src/gmail", async (orig) => ({ ...(await orig<typeof import("../src/gmail")>()), gmailAccount: () => "me@gmail.test", searchJobMessageIds: m.searchIds, getMessage: m.getMessage }));
vi.mock("../src/classify", () => ({ classifyEmail: m.classifyEmail }));
vi.mock("../src/match/matcher", async (orig) => ({ ...(await orig<typeof import("../src/match/matcher")>()), matchPosting: m.matchPosting }));
vi.mock("../src/apply/engine", async (orig) => ({ ...(await orig<typeof import("../src/apply/engine")>()), applyPosting: m.applyPosting }));
vi.mock("../src/ats/boards", async (orig) => ({ ...(await orig<typeof import("../src/ats/boards")>()), listBoardJobs: m.listBoardJobs }));

import { withAccount, type Account } from "../src/account";
import { configureCore } from "../src/config";
import { all, get, getSetting, run } from "../src/db";
import { findOrCreateAccount } from "../src/accounts";
import { startAccountBackground, stopAccountBackground, stopAllBackground, type BackgroundDeps } from "../src/background";
import { syncNow } from "../src/sync";
import { drainQueue, runMatching } from "../src/engine/pipeline";
import { watchFavorites } from "../src/discovery/favorites";
import { listPostings, upsertPosting } from "../src/discovery/postings";
import { setPref } from "../src/engine/prefs";
import { acceptTerms } from "../src/terms";
import { AiLimitError } from "../src/usage";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-stop-midloop-"));
beforeAll(() => { vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", ""); configureCore({ dataDir: root }); });
afterEach(async () => { await stopAllBackground(); vi.clearAllMocks(); });

/** Run `work` as this account's engine tick (tracked in-flight work), firing it at once. */
function tick(a: Account, work: () => Promise<unknown>) {
  const timers: Array<() => void> = [];
  const deps: Partial<BackgroundDeps> = { setTimer: (fn) => timers.push(fn), clearTimer: () => {}, syncOnce: async () => null, pollMinutes: () => 10, engineOnce: async () => { await new Promise((r) => setTimeout(r, 0)); await work(); } };   // yields first, as a real tick does
  startAccountBackground(a, { inboxSync: false, engine: true }, deps);
  timers.splice(0).forEach((f) => f());
}

/** Resolves to "stopped" if p settles within ms, else "hung". */
const within = (p: Promise<unknown>, ms = 2_000) => Promise.race([p.then(() => "stopped"), new Promise((r) => setTimeout(() => r("hung"), ms).unref())]);

let stop: Promise<void> | null = null;
const requestStop = (a: Account) => { stop ??= stopAccountBackground(a.id); };   // never awaited from inside the tick
const posting = (title: string) =>
  upsertPosting({ source: "favorite", sourceRef: `sm:${title}`, company: `${title} Co`, title, location: "Remote", remote: true, url: null, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${encodeURIComponent(title)}`, ats: "greenhouse", board: "x", atsJobId: title, description: "Python", postedAt: new Date().toISOString() }).id;

describe("I4: stop mid-loop", () => {
  it("the inbox sync batch stops after the current email and leaves the window where it was", async () => {
    stop = null;
    const a = findOrCreateAccount({ email: "stop-sync@example.com", provider: "google" });
    m.searchIds.mockResolvedValue(Array.from({ length: 100 }, (_, i) => `msg-${i}`));
    m.classifyEmail.mockResolvedValue(null);
    m.getMessage.mockImplementation(async (id: string) => {
      if (id === "msg-98") requestStop(a);                // ids are processed oldest (last) first
      return { id, threadId: `t-${id}`, rfcMessageId: null, references: null, from: "hr@acme.test", to: "me@gmail.test", subject: "s", date: new Date().toISOString(), snippet: "", body: "" };
    });
    tick(a, () => syncNow());
    await vi.waitFor(() => expect(stop).not.toBeNull());
    expect(await within(stop!)).toBe("stopped");
    expect(m.getMessage).toHaveBeenCalledTimes(2);
    expect(withAccount(a, () => getSetting("last_sync_at"))).toBe("");   // the rest is picked up next time
    expect(withAccount(a, () => get<{ n: number }>("SELECT COUNT(*) n FROM emails")!.n)).toBe(2);
  });

  it("matching stops after the current posting; the rest stay new", async () => {
    stop = null;
    const a = findOrCreateAccount({ email: "stop-match@example.com", provider: "google" });
    withAccount(a, () => { for (const t of ["One", "Two", "Three", "Four"]) posting(t); });
    m.matchPosting.mockImplementation(async () => { requestStop(a); return { score: 10, reasons: [], gaps: [], resumeId: 1 }; });
    tick(a, () => runMatching());
    await vi.waitFor(() => expect(stop).not.toBeNull());
    expect(await within(stop!)).toBe("stopped");
    expect(m.matchPosting).toHaveBeenCalledTimes(1);
    expect(withAccount(a, () => listPostings("new").length)).toBe(3);
  });

  it("the favorites check stops after the current company; the rest stay due", async () => {
    stop = null;
    const a = findOrCreateAccount({ email: "stop-fav@example.com", provider: "google" });
    withAccount(a, () => {
      for (const b of ["f1", "f2", "f3"]) run("INSERT INTO favorites(company, careers_url, ats, board) VALUES(?, ?, 'greenhouse', ?)", b, `https://${b}.test`, b);
    });
    m.listBoardJobs.mockImplementation(async () => { requestStop(a); return []; });
    tick(a, () => watchFavorites({ force: true }));
    await vi.waitFor(() => expect(stop).not.toBeNull());
    expect(await within(stop!)).toBe("stopped");
    expect(m.listBoardJobs).toHaveBeenCalledTimes(1);
    expect(withAccount(a, () => all("SELECT 1 FROM favorites WHERE last_checked_at IS NULL").length)).toBe(2);
  });

  it("the polite pause between applications wakes as soon as the account starts stopping", async () => {
    stop = null;
    const a = findOrCreateAccount({ email: "stop-sleep@example.com", provider: "google" });
    const ids = withAccount(a, () => {
      acceptTerms(); // the usage notice: nothing is submitted without it
      setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
      setPref("daily_cap", "100");
      return ["P1", "P2"].map((t) => { const id = posting(t); run("UPDATE postings SET state = 'queued', match_score = 90, mode = 'dry_run', resume_id = 1 WHERE id = ?", id); return id; });
    });
    m.applyPosting.mockImplementation(async (id: number) => {
      run("UPDATE postings SET state = 'dry_run' WHERE id = ?", id);
      run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'dry_run', 'dry_run_ok')", id, new Date().toISOString());
      return { result: "dry_run_ok", reason: "", runId: 1 };
    });
    let sleeping = false;
    const sleep = () => { sleeping = true; return new Promise<void>(() => {}); };   // a 30–90 s pause that never ends on its own
    const driver = { newPage: vi.fn(), close: vi.fn(async () => {}) };
    tick(a, () => drainQueue({ driver: driver as never, sleep }));
    await vi.waitFor(() => expect(sleeping).toBe(true));
    requestStop(a);
    expect(await within(stop!)).toBe("stopped");
    expect(m.applyPosting).toHaveBeenCalledTimes(1);
    expect(withAccount(a, () => get<{ state: string }>("SELECT state FROM postings WHERE id = ?", ids[1])!.state)).toBe("queued");
  });
});

describe("the monthly AI limit during inbox sync", () => {
  it("stops at the first refused call; the rest stay unsynced and the window doesn't move", async () => {
    const a = findOrCreateAccount({ email: "limit-sync@example.com", provider: "google" });
    m.searchIds.mockResolvedValue(Array.from({ length: 10 }, (_, i) => `lim-${i}`));
    m.classifyEmail.mockRejectedValue(new AiLimitError(5, 5));
    m.getMessage.mockImplementation(async (id: string) => ({ id, threadId: `t-${id}`, rfcMessageId: null, references: null, from: "hr@acme.test", to: "me@gmail.test", subject: "s", date: new Date().toISOString(), snippet: "", body: "" }));
    const r = await withAccount(a, () => syncNow());
    expect(m.classifyEmail).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ remaining: 10, errors: [expect.stringMatching(/monthly AI limit/)] });
    expect(withAccount(a, () => getSetting("last_sync_at"))).toBe("");
    expect(withAccount(a, () => get<{ n: number }>("SELECT COUNT(*) n FROM emails")!.n)).toBe(0);
  });
});
