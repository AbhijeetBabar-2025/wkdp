import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-pipe-"));
});

const m = vi.hoisted(() => ({ matchPosting: vi.fn(), applyPosting: vi.fn(), launchDriver: vi.fn() }));
vi.mock("../../src/match/matcher", async (orig) => ({ ...(await orig<typeof import("../../src/match/matcher")>()), matchPosting: m.matchPosting }));
vi.mock("../../src/browser/driver", async (orig) => ({ ...(await orig<typeof import("../../src/browser/driver")>()), launchDriver: m.launchDriver }));
vi.mock("../../src/apply/engine", async (orig) => ({ ...(await orig<typeof import("../../src/apply/engine")>()), applyPosting: m.applyPosting }));

import { drainQueue, engineTick, isOutageError, prepareTick, runMatching, todayDigest } from "../../src/engine/pipeline";
import { getPosting, listPostings, upsertPosting } from "../../src/discovery/postings";
import { getPref, isDryRun, setPref } from "../../src/engine/prefs";
import { get, run } from "../../src/db";
import { withApplySlot } from "../../src/applySlot";
import { AiLimitError, recordUsage } from "../../src/usage";
import { setPostingState } from "../../src/discovery/postings";
import { acceptTerms } from "../../src/terms";

acceptTerms(); // the usage notice: nothing is submitted without it (tests/engine/safety.test.ts)
setPref("site_hourly_cap", "20"); // these tests aren't about pacing; they queue many greenhouse.io jobs in one hour

const add = (title: string, company = "Acme") =>
  upsertPosting({ source: "favorite", sourceRef: `r:${title}:${company}`, company, title, location: "Remote", remote: true, url: null, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${encodeURIComponent(title + company)}`, ats: "greenhouse", board: "x", atsJobId: `${title}:${company}`, description: "Python", postedAt: new Date().toISOString() }).id;
const noSleep = async () => {};
const driver = { newPage: vi.fn(), close: vi.fn(async () => {}) };

describe("runMatching", () => {
  it("filters, scores, gates and queues with the right mode", async () => {
    setPref("titles", "engineer");
    const good = add("Senior Engineer");
    const low = add("Platform Engineer");
    const sales = add("Account Executive");
    m.matchPosting.mockImplementation(async (p: { title: string }) => ({ score: p.title.startsWith("Senior") ? 88 : 60, reasons: ["r"], gaps: [], resumeId: 1 }));
    const r = await runMatching();
    expect(r).toMatchObject({ filtered: 1, queued: 1, skipped: 1 });
    expect(getPosting(good)).toMatchObject({ state: "queued", mode: "dry_run", match_score: 88, resume_id: 1 });
    expect(getPosting(low)!.state).toBe("skipped");
    expect(getPosting(sales)!.state).toBe("filtered");
    expect(m.matchPosting).toHaveBeenCalledTimes(2); // prefiltered job never hits the AI
  });

  it("holds when paused and re-gates held postings later", async () => {
    setPref("paused", "1");
    const id = add("Staff Engineer", "Globex");
    m.matchPosting.mockResolvedValueOnce({ score: 90, reasons: [], gaps: [], resumeId: 1 });
    expect((await runMatching()).held).toBe(1);
    expect(getPosting(id)).toMatchObject({ state: "matched", state_reason: "Auto-apply is paused" });
    setPref("paused", "0");
    await runMatching();
    expect(getPosting(id)!.state).toBe("queued");
  });
});

describe("drainQueue (Review Focus #5)", () => {
  it("applies best-scored first, waits between, stops when paused mid-queue", async () => {
    const order: number[] = [];
    m.applyPosting.mockImplementation(async (id: number) => {
      order.push(id);
      setPref("paused", "1"); // user hits Pause during the first application
      run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'dry_run', 'dry_run_ok')", id, new Date().toISOString());
      return { result: "dry_run_ok", reason: "", runId: 1 };
    });
    const sleep = vi.fn(noSleep);
    const queued = listPostings("queued");
    expect(queued.length).toBe(2);
    await drainQueue({ driver, sleep });
    expect(order).toEqual([queued[0].id]); // highest score first, then paused
    expect(driver.close).not.toHaveBeenCalled(); // an injected driver belongs to the caller
    expect(todayDigest().dry_run_ok).toBe(1);
    setPref("paused", "0");
  });

  it("without an injected driver, each posting launches its own browser inside the apply slot and closes it", async () => {
    setPref("paused", "0");
    setPref("daily_cap", "100");
    run("UPDATE postings SET state = 'skipped' WHERE state = 'queued'");
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    const ids = [add("Own Driver One", "OwnCo1"), add("Own Driver Two", "OwnCo2")];
    for (const id of ids) run("UPDATE postings SET state = 'queued', match_score = 90, mode = 'dry_run', resume_id = 1 WHERE id = ?", id);
    const launched: Array<{ newPage: unknown; close: ReturnType<typeof vi.fn> }> = [];
    m.launchDriver.mockReset();
    m.launchDriver.mockImplementation(async () => { const d = { newPage: vi.fn(), close: vi.fn(async () => {}) }; launched.push(d); return d; });
    const used: unknown[] = [];
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation(async (id: number, o: { driver: unknown }) => {
      used.push(o.driver);
      expect(launched.at(-1)!.close).not.toHaveBeenCalled(); // still open while applying
      run("UPDATE postings SET state = 'dry_run' WHERE id = ?", id);
      return { result: "dry_run_ok", reason: "", runId: 1 };
    });
    await drainQueue({ sleep: noSleep });
    expect(launched).toHaveLength(2);
    expect(used).toEqual(launched);
    for (const d of launched) expect(d.close).toHaveBeenCalledTimes(1);
    for (const id of ids) run("DELETE FROM apply_runs WHERE posting_id = ?", id);
  });

  it("stops at the daily cap", async () => {
    setPref("daily_cap", "1"); // one dry run already recorded today
    m.applyPosting.mockClear();
    await drainQueue({ driver, sleep: noSleep });
    expect(m.applyPosting).not.toHaveBeenCalled();
  });
});

describe("drainQueue re-gating and failures", () => {
  const queue = (title: string, company: string, score: number, mode: "dry_run" | "live") => {
    const id = add(title, company);
    run("UPDATE postings SET state = 'queued', match_score = ?, mode = ?, resume_id = 1 WHERE id = ?", score, mode, id);
    return id;
  };
  const clearQueue = () => run("UPDATE postings SET state = 'skipped' WHERE state = 'queued'");
  const okOutcome = async (id?: number) => {
    if (id) run("UPDATE postings SET state = 'dry_run' WHERE id = ?", id); // what the real engine does
    return { result: "dry_run_ok" as const, reason: "", runId: 1 };
  };

  it("re-checks the per-company cap right before applying", async () => {
    clearQueue();
    setPref("paused", "0");
    setPref("daily_cap", "100");
    setPref("per_company_cap", "2");
    setPref("dry_run_until", "2000-01-01T00:00:00.000Z"); // dry-run window over: live
    const prior = [queue("Cap Prior A", "CapCo", 99, "live"), queue("Cap Prior B", "CapCo", 98, "live")];
    const over = queue("Cap Over", "CapCo", 50, "live");
    for (const id of prior) run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'live', 'check_manually')", id, new Date().toISOString());
    for (const id of prior) run("UPDATE postings SET state = 'check_manually' WHERE id = ?", id);
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation((id: number) => okOutcome(id));
    await drainQueue({ driver, sleep: noSleep });
    expect(m.applyPosting).not.toHaveBeenCalledWith(over, expect.anything());
    expect(getPosting(over)!.state).toBe("skipped");
  });

  // I5: the wait for the slot can be another account's whole apply; what changed meanwhile must win.
  const whileWaitingForSlot = async (change: () => void) => {
    let release!: () => void;
    const holder = withApplySlot(() => new Promise<void>((r) => (release = r)));   // another account's apply
    const drain = drainQueue({ driver, sleep: noSleep });
    await new Promise((r) => setTimeout(r, 10));
    change();
    release();
    await holder;
    return drain;
  };

  it("I5: Pause pressed while waiting for the apply slot means no apply; the posting stays queued", async () => {
    clearQueue();
    setPref("paused", "0");
    setPref("daily_cap", "100");
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    const id = queue("Slot Pause", "SlotPauseCo", 90, "dry_run");
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation((id: number) => okOutcome(id));
    await whileWaitingForSlot(() => setPref("paused", "1"));
    expect(m.applyPosting).not.toHaveBeenCalled();
    expect(getPosting(id)!.state).toBe("queued");
    setPref("paused", "0");
  });

  it("I5: the daily cap reached while waiting for the apply slot means no apply; the posting stays queued", async () => {
    clearQueue();
    setPref("paused", "0");
    setPref("daily_cap", "50");
    const id = queue("Slot Cap", "SlotCapCo", 90, "dry_run");
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation((id: number) => okOutcome(id));
    await whileWaitingForSlot(() => setPref("daily_cap", "1"));   // today's earlier dry runs already reach 1
    expect(m.applyPosting).not.toHaveBeenCalled();
    expect(getPosting(id)!.state).toBe("queued");
    setPref("daily_cap", "100");
  });

  it("I5: a gate change while waiting for the apply slot (minimum score raised) skips the posting", async () => {
    clearQueue();
    setPref("min_score", "75");
    const id = queue("Slot Score", "SlotScoreCo", 90, "dry_run");
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation((id: number) => okOutcome(id));
    await whileWaitingForSlot(() => setPref("min_score", "95"));
    expect(m.applyPosting).not.toHaveBeenCalled();
    expect(getPosting(id)!.state).toBe("skipped");
    setPref("min_score", "75");
  });

  it("uses the fresh gate mode, not the stored one", async () => {
    clearQueue();
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    const id = queue("Mode Check", "ModeCo", 90, "live");
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation((id: number) => okOutcome(id));
    await drainQueue({ driver, sleep: noSleep });
    expect(m.applyPosting).toHaveBeenCalledWith(id, expect.objectContaining({ mode: "dry_run" }));
  });

  it("a throwing applyPosting follows the failed policy and the drain continues", async () => {
    clearQueue();
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    const bad = queue("Throws", "ThrowCo", 95, "dry_run");
    const good = queue("Fine", "FineCo", 90, "dry_run");
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation(async (id: number) => {
      if (id === bad) throw new Error("boom");
      return okOutcome(id);
    });
    const out = await drainQueue({ driver, sleep: noSleep });
    expect(out).toHaveLength(1);
    expect(m.applyPosting).toHaveBeenCalledWith(good, expect.anything());
    expect(getPosting(bad)).toMatchObject({ state: "matched" });
    expect(getPosting(bad)!.state_reason).toContain("boom");
  });
});

describe("match failures (I3)", () => {
  it("counts attempts; a second failure skips the posting with the reason", async () => {
    setPref("titles", "");
    setPref("paused", "0");
    const id = add("Flaky Match Engineer", "FlakyCo");
    m.matchPosting.mockReset();
    m.matchPosting.mockRejectedValue(new Error("The model didn't return a usable match score")); // wave 2: "timeout" is now an outage (N1)
    try {
      expect((await runMatching()).errors).toBeGreaterThanOrEqual(1);
      expect(getPosting(id)!.state).toBe("new"); // first failure: retried next cycle
      expect(get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", id)!.n).toBe(1);
      await runMatching();
      expect(getPosting(id)).toMatchObject({ state: "skipped", state_reason: "Match failed twice: The model didn't return a usable match score" });
      expect(get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", id)!.n).toBe(2);
    } finally {
      m.matchPosting.mockReset();
    }
  });
});

describe("outage-safe matching (N1)", () => {
  it.each([
    [new TypeError("fetch failed"), true],
    [Object.assign(new Error("connect"), { code: "ECONNREFUSED" }), true],
    [new Error("getaddrinfo ENOTFOUND api.anthropic.com"), true],
    [Object.assign(new Error("x"), { code: "ETIMEDOUT" }), true],
    [Object.assign(new Error("The operation was aborted"), { name: "AbortError" }), true],
    [Object.assign(new Error("Too Many Requests"), { status: 429 }), true],
    [Object.assign(new Error("upstream"), { status: 503 }), true],
    [new Error("Overloaded"), true],
    [new TypeError("fetch failed", { cause: Object.assign(new Error("connect"), { code: "ECONNRESET" }) }), true],
    [new Error("The model didn't return a usable match score"), false],
    [new SyntaxError("Unexpected token } in JSON"), false],
    [Object.assign(new Error("Bad request"), { status: 400 }), false],
  ])("%s → outage %s", (err, outage) => expect(isOutageError(err)).toBe(outage));

  it("a connection error stops the batch, leaves postings new with attempts 0", async () => {
    run("UPDATE postings SET state = 'skipped' WHERE state IN ('new','matched','queued')");
    setPref("titles", "");
    const a = add("Outage A Engineer", "OutCoA");
    const b = add("Outage B Engineer", "OutCoB");
    m.matchPosting.mockReset();
    m.matchPosting.mockRejectedValue(new TypeError("fetch failed"));
    try {
      const r = await runMatching();
      expect(r.errors).toBe(1);
      expect(m.matchPosting).toHaveBeenCalledTimes(1); // batch stopped after the first outage
      for (const id of [a, b]) {
        expect(getPosting(id)!.state).toBe("new");
        expect(get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", id)!.n).toBe(0);
      }
      await runMatching(); // still down: still nothing counted
      expect(get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", a)!.n).toBe(0);
    } finally {
      m.matchPosting.mockReset();
      run("UPDATE postings SET state = 'skipped' WHERE id IN (?, ?)", a, b);
    }
  });

  it("the monthly AI limit stops matching like an outage: nothing is counted against the postings", async () => {
    run("UPDATE postings SET state = 'skipped' WHERE state IN ('new','matched','queued')");
    setPref("titles", "");
    const a = add("Limit A Engineer", "LimCoA");
    const b = add("Limit B Engineer", "LimCoB");
    m.matchPosting.mockReset();
    m.matchPosting.mockRejectedValue(new AiLimitError(5, 5.2));
    try {
      expect((await runMatching()).errors).toBe(1);
      expect(m.matchPosting).toHaveBeenCalledTimes(1);
      for (const id of [a, b]) expect(getPosting(id)).toMatchObject({ state: "new", match_attempts: 0 });
    } finally {
      m.matchPosting.mockReset();
      run("UPDATE postings SET state = 'skipped' WHERE id IN (?, ?)", a, b);
    }
  });

  it("the apply queue waits while the monthly AI limit is reached, then carries on", async () => {
    run("UPDATE postings SET state = 'skipped' WHERE state IN ('new','matched','queued')");
    const id = add("Limit Queue Engineer", "LimQ");
    setPostingState(id, "queued", null, { match_score: 95, mode: "dry_run", resume_id: 1 });
    setPref("ai_monthly_cap_usd", "1");
    recordUsage({ provider: "claude", model: "claude-opus-5-5", purpose: "agent", inputTokens: 250_000, outputTokens: 0 });
    m.applyPosting.mockReset();
    m.applyPosting.mockResolvedValue({ result: "dry_run_ok", reason: "ok", runId: 1 });
    try {
      expect(await drainQueue({ driver: driver as never, sleep: noSleep })).toEqual([]);
      expect(m.applyPosting).not.toHaveBeenCalled();
      expect(getPosting(id)!.state).toBe("queued");
      setPref("ai_monthly_cap_usd", "2");
      await drainQueue({ driver: driver as never, sleep: noSleep, max: 1 });
      expect(m.applyPosting).toHaveBeenCalledTimes(1);
    } finally {
      setPref("ai_monthly_cap_usd", "");
      run("DELETE FROM ai_usage");
      m.applyPosting.mockReset();
      run("UPDATE postings SET state = 'skipped' WHERE id = ?", id);
    }
  });

  it("a successful match resets the attempt counter", async () => {
    setPref("titles", "");
    const id = add("Recovering Engineer", "RecoverCo");
    m.matchPosting.mockReset();
    m.matchPosting.mockRejectedValueOnce(new Error("The model didn't return a usable match score"));
    m.matchPosting.mockResolvedValue({ score: 10, reasons: [], gaps: [], resumeId: 1 });
    try {
      await runMatching();
      expect(get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", id)!.n).toBe(1);
      await runMatching();
      expect(getPosting(id)!.state).not.toBe("new");
      expect(get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", id)!.n).toBe(0);
    } finally {
      m.matchPosting.mockReset();
    }
  });
});

describe("tick start (I4)", () => {
  it("prepareTick starts a time-bounded dry-run window and never moves it", () => {
    setPref("dry_run_until", "");
    prepareTick();
    const until = getPref("dry_run_until");
    expect(until).not.toBe("");
    expect(isDryRun()).toBe(true);
    expect(isDryRun(new Date(Date.now() + 8 * 86_400_000))).toBe(false);
    prepareTick();
    expect(getPref("dry_run_until")).toBe(until);
  });

  it("engineTick runs it before draining", async () => {
    run("UPDATE postings SET state = 'skipped' WHERE state IN ('new','matched','queued')"); // nothing to discover/match/apply
    setPref("dry_run_until", "");
    await engineTick();
    expect(getPref("dry_run_until")).not.toBe("");
    expect(isDryRun(new Date(Date.now() + 8 * 86_400_000))).toBe(false);
  });
});

describe("C1 follow-through in the pipeline", () => {
  it("a posting held as 'Paused before submit' is re-gated back to queued once resumed", async () => {
    setPref("paused", "0");
    setPref("daily_cap", "100");
    const id = add("Paused Submit Engineer", "PauseCo");
    run("UPDATE postings SET state = 'matched', state_reason = 'Paused before submit', match_score = 95, resume_id = 1 WHERE id = ?", id);
    await runMatching();
    expect(getPosting(id)!.state).toBe("queued");
    run("UPDATE postings SET state = 'skipped' WHERE id = ?", id);
  });

  it("a failed run never overwrites a state the user set during it", async () => {
    run("UPDATE postings SET state = 'skipped' WHERE state = 'queued'");
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    const id = add("User Skipped Engineer", "UserCo");
    run("UPDATE postings SET state = 'queued', match_score = 90, mode = 'dry_run', resume_id = 1 WHERE id = ?", id);
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation(async (pid: number) => {
      run("UPDATE postings SET state = 'skipped', state_reason = 'Skipped by you' WHERE id = ?", pid);
      return { result: "failed", reason: "timeout", runId: 1 };
    });
    await drainQueue({ driver, sleep: noSleep });
    expect(getPosting(id)).toMatchObject({ state: "skipped", state_reason: "Skipped by you" });
  });
});
