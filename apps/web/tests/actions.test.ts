import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-act-"));
  process.env.SESSION_SECRET = "x".repeat(32); // obviously fake, so secret scanners don't flag it
});
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// Real core code in a real account scope; only the cookie lookup is replaced.
vi.mock("@/lib/session", async () => {
  const [{ withAccount }, { findOrCreateAccount }, { ensureProfile }, { get }] = await Promise.all([
    import("@offerward/core/account"),
    import("@offerward/core/accounts"),
    import("@/lib/profile"),
    import("@offerward/core/db"),
  ]);
  const testAccount = findOrCreateAccount({ email: "actions@example.com", provider: "google" });
  const ctx = () => {
    withAccount(testAccount, () => ensureProfile({ email: testAccount.email }));
    const user = withAccount(testAccount, () => get("SELECT * FROM user ORDER BY id LIMIT 1"));
    return { account: testAccount, user };
  };
  return {
    scoped: vi.fn(async (fn: (c: ReturnType<typeof ctx>) => unknown) => withAccount(testAccount, () => fn(ctx()))),
    scopedApi: vi.fn(async (fn: (c: ReturnType<typeof ctx>) => unknown) => withAccount(testAccount, () => fn(ctx()))),
  };
});

import { scoped } from "@/lib/session";
import { dismissCheckManuallyAction, markAppliedManuallyAction, queuePostingAction, saveAiCapAction, savePrefsAction, skipPostingAction } from "../app/engine-actions";
import { getPosting, setPostingState, upsertPosting } from "@offerward/core/discovery/postings";
import { getPref, parsePrefNumber, setPref } from "@offerward/core/engine/prefs";
import { all, run } from "@offerward/core/db";
import { withAccount } from "@offerward/core/account";
import { findOrCreateAccount } from "@offerward/core/accounts";

// Same account the mocked scoped() runs actions in, so the test's own core calls see the same database.
const testAccount = findOrCreateAccount({ email: "actions@example.com", provider: "google" });
const inAcct = <T>(fn: () => T) => withAccount(testAccount, fn);

const add = (t: string) =>
  upsertPosting({ source: "favorite", sourceRef: `a:${t}`, company: "Acme", title: t, location: null, remote: true, url: null, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${t}`, ats: "greenhouse", board: "x", atsJobId: t, description: null, postedAt: null }).id;
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("actions enter the account scope themselves", () => {
  // Called with NO surrounding scope: the only way the core finds an account is the action's own scoped() call.
  it("a bare action call reaches the account database through scoped()", async () => {
    vi.mocked(scoped).mockClear();
    await savePrefsAction(fd({ min_score: "61" }));
    expect(scoped).toHaveBeenCalledTimes(1);
    expect(inAcct(() => getPref("min_score"))).toBe("61");
  });
  it("fails closed when the action is run outside any scope without scoped()", () => {
    expect(() => getPref("min_score")).toThrow(/No account in scope/);
  });
});

describe("parsePrefNumber / savePrefsAction", () => {
  it("rejects blank and out-of-range", () => {
    expect(parsePrefNumber("min_score", "")).toBeNull();
    expect(parsePrefNumber("min_score", "  ")).toBeNull();
    expect(parsePrefNumber("min_score", null)).toBeNull();
    expect(parsePrefNumber("daily_cap", "0")).toBeNull();
    expect(parsePrefNumber("min_score", "101")).toBeNull();
    expect(parsePrefNumber("max_age_days", "366")).toBeNull();
    expect(parsePrefNumber("min_score", "0")).toBe(0);
    expect(parsePrefNumber("per_company_cap", "20")).toBe(20);
  });
  it("keeps the old value when blank", () => inAcct(async () => {
    setPref("min_score", "80");
    await savePrefsAction(fd({ min_score: "", daily_cap: "5" }));
    expect(getPref("min_score")).toBe("80");
    expect(getPref("daily_cap")).toBe("5");
  }));
  it("the AI agent may submit only while its box is ticked (off by default)", () => inAcct(async () => {
    expect(getPref("agent_submit")).toBe("0");
    await savePrefsAction(fd({ agent_submit: "on" }));
    expect(getPref("agent_submit")).toBe("1");
    await savePrefsAction(fd({}));
    expect(getPref("agent_submit")).toBe("0");
  }));
});

describe("saveAiCapAction", () => {
  it("saves a monthly limit in dollars, rounded to cents; blank means no limit", () => inAcct(async () => {
    expect(await saveAiCapAction(fd({ ai_monthly_cap_usd: "12.345" }))).toMatchObject({ ok: true, message: expect.stringMatching(/\$12\.35 a month/) });
    expect(getPref("ai_monthly_cap_usd")).toBe("12.35");
    expect(await saveAiCapAction(fd({ ai_monthly_cap_usd: " " }))).toMatchObject({ ok: true, message: "No monthly AI limit." });
    expect(getPref("ai_monthly_cap_usd")).toBe("");
  }));
  it("refuses zero, negative, huge or non-numbers and keeps the old limit", () => inAcct(async () => {
    setPref("ai_monthly_cap_usd", "20");
    for (const bad of ["0", "-5", "abc", "100001"]) {
      expect(await saveAiCapAction(fd({ ai_monthly_cap_usd: bad }))).toMatchObject({ ok: false, message: expect.stringMatching(/between \$0\.01 and \$100,000/) });
    }
    expect(getPref("ai_monthly_cap_usd")).toBe("20");
    setPref("ai_monthly_cap_usd", "");
  }));
});

describe("posting action guards", () => {
  it("mark-applied is not duplicated and needs an eligible state", () => inAcct(async () => {
    const id = add("a1");
    await markAppliedManuallyAction(id); // state 'new' -> ignored
    expect(all("SELECT 1 FROM applications WHERE posting_id = ?", id)).toHaveLength(0);
    setPostingState(id, "needs_you", "x");
    await markAppliedManuallyAction(id);
    await markAppliedManuallyAction(id);
    expect(all("SELECT 1 FROM applications WHERE posting_id = ?", id)).toHaveLength(1);
    expect(getPosting(id)!.state).toBe("applied");
  }));
  it("queue/skip do nothing after applied or a risky run", () => inAcct(async () => {
    const id = add("a2");
    setPostingState(id, "applied", "done");
    await queuePostingAction(id, true);
    await skipPostingAction(id);
    expect(getPosting(id)!.state).toBe("applied");
    const id2 = add("a3");
    setPostingState(id2, "needs_you", "x");
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'live', 'submitting')", id2, new Date().toISOString());
    await queuePostingAction(id2, true);
    await skipPostingAction(id2);
    expect(getPosting(id2)!.state).toBe("needs_you");
    const id3 = add("a4");
    await queuePostingAction(id3, true);
    expect(getPosting(id3)!.state).toBe("queued");
    await queuePostingAction(-1, true);
    await queuePostingAction(1.5, true);
  }));

  it("C1: queue refuses while a run is in progress; skip is honoured mid-run (engine re-checks before Submit)", () => inAcct(async () => {
    const id = add("a5");
    setPostingState(id, "matched", "held");
    const runId = run("INSERT INTO apply_runs(posting_id, started_at, mode) VALUES(?, ?, 'live')", id, new Date().toISOString());
    await queuePostingAction(id, true);
    expect(getPosting(id)!.state).toBe("matched");
    // A stale open run (older than 30 minutes) no longer blocks queueing.
    run("UPDATE apply_runs SET started_at = ? WHERE id = ?", new Date(Date.now() - 31 * 60_000).toISOString(), runId);
    await queuePostingAction(id, true);
    expect(getPosting(id)!.state).toBe("queued");
    run("UPDATE apply_runs SET started_at = ? WHERE id = ?", new Date().toISOString(), runId);
    await skipPostingAction(id);
    expect(getPosting(id)!.state).toBe("skipped");
  }));

  it("M5: dismiss works only from check_manually, sets skipped, keeps the runs", () => inAcct(async () => {
    const id = add("a6");
    setPostingState(id, "needs_you", "x");
    await dismissCheckManuallyAction(id);
    expect(getPosting(id)!.state).toBe("needs_you");
    setPostingState(id, "check_manually", "Interrupted after Submit");
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'live', 'check_manually')", id, new Date().toISOString());
    await dismissCheckManuallyAction(-1);
    await dismissCheckManuallyAction(id);
    expect(getPosting(id)).toMatchObject({ state: "skipped", state_reason: "You confirmed it wasn't submitted" });
    expect(all("SELECT 1 FROM apply_runs WHERE posting_id = ?", id)).toHaveLength(1);
    await queuePostingAction(id, true); // still never re-queued: a run may have submitted
    expect(getPosting(id)!.state).toBe("skipped");
  }));
});
