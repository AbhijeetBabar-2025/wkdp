import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const m = vi.hoisted(() => ({ matchPosting: vi.fn(), applyPosting: vi.fn() }));
vi.mock("../../src/match/matcher", async (orig) => ({ ...(await orig<typeof import("../../src/match/matcher")>()), matchPosting: m.matchPosting }));
vi.mock("../../src/apply/engine", async (orig) => ({ ...(await orig<typeof import("../../src/apply/engine")>()), applyPosting: m.applyPosting }));

import { currentAccount, withAccount, type Account } from "../../src/account";
import { configureCore } from "../../src/config";
import { run } from "../../src/db";
import { createSession, findOrCreateAccount } from "../../src/accounts";
import { startAccountBackground, stopAllBackground } from "../../src/background";
import { withApplySlot } from "../../src/applySlot";
import { drainQueue } from "../../src/engine/pipeline";
import { acceptTerms } from "../../src/terms";
import { getPosting, upsertPosting } from "../../src/discovery/postings";
import { setPref } from "../../src/engine/prefs";
import { signOut } from "../../src/lifecycle";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-signout-drain-"));
beforeAll(() => { vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", ""); configureCore({ dataDir: root }); });
afterEach(async () => { await stopAllBackground(); });

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let n = 0;
  return {
    setTimer: (fn: () => void) => (pending.set(++n, fn), n),
    clearTimer: (t: unknown) => void pending.delete(t as number),
    fireAll: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((f) => f()); },
  };
}

/** A queued dry-run posting in this account's own database. */
const queued = (account: Account, title: string) =>
  withAccount(account, () => {
    acceptTerms(); // the usage notice: nothing is submitted without it
    setPref("site_hourly_cap", "20"); // not a pacing test
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    setPref("daily_cap", "100");
    const id = upsertPosting({ source: "favorite", sourceRef: `so:${title}`, company: `${title} Co`, title, location: "Remote", remote: true, url: null, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${encodeURIComponent(title)}`, ats: "greenhouse", board: "x", atsJobId: title, description: "Python", postedAt: new Date().toISOString() }).id;
    run("UPDATE postings SET state = 'queued', match_score = 90, mode = 'dry_run', resume_id = 1 WHERE id = ?", id);
    return id;
  });

describe("sign-out while another account holds the apply slot", () => {
  it("A's queued apply never runs after A signs out; B re-acquires the slot per posting", async () => {
    const a = findOrCreateAccount({ email: "drain-a@example.com", provider: "google" });
    const b = findOrCreateAccount({ email: "drain-b@example.com", provider: "google" });
    const token = createSession(a.id).token;
    const a1 = queued(a, "A One");
    const b1 = queued(b, "B One");
    const b2 = queued(b, "B Two");

    const seen: Array<[number, number]> = []; // [account, posting] each apply the fake driver was used for
    const driver = { newPage: vi.fn(), close: vi.fn(async () => {}), seen };
    const log: string[] = [];
    let releaseB1!: () => void;
    m.applyPosting.mockReset();
    m.applyPosting.mockImplementation(async (id: number, opts: { driver: typeof driver }) => {
      const acct = currentAccount().id;
      opts.driver.seen.push([acct, id]);
      log.push(`${acct === a.id ? "A" : "B"}:${id}`);
      if (acct === b.id && id === b1) await new Promise<void>((r) => (releaseB1 = r));
      run("UPDATE postings SET state = 'dry_run' WHERE id = ?", id);
      run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'dry_run', 'dry_run_ok')", id, new Date().toISOString());
      return { result: "dry_run_ok", reason: "", runId: 1 };
    });
    const sleep = vi.fn(async () => {});

    // B's drain takes the slot and hangs mid-apply.
    const bDrain = withAccount(b, () => drainQueue({ driver, sleep }));
    await vi.waitFor(() => expect(log).toEqual([`B:${b1}`]));

    // A's engine tick reaches the slot and waits behind B.
    const t = fakeTimers();
    startAccountBackground(a, { inboxSync: false, engine: true }, { ...t, syncOnce: async () => null, pollMinutes: () => 10, engineOnce: async () => { await drainQueue({ driver, sleep }); } });
    t.fireAll();
    await new Promise((r) => setTimeout(r, 10));
    const probe = withApplySlot(async () => void log.push("probe")); // queued after A, before B's next posting

    // A's last session signs out while A waits for the slot.
    let done = false;
    const out = signOut(token).then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBe(false); // waits for A's in-flight tick

    releaseB1();
    expect(await out).toEqual({ accountId: a.id, lastSession: true });
    await probe;
    const bOut = await bDrain;

    expect(seen.filter(([acct]) => acct === a.id)).toEqual([]); // A never applied
    expect(withAccount(a, () => getPosting(a1)!.state)).toBe("queued");
    expect(bOut.map((o) => o.result)).toEqual(["dry_run_ok", "dry_run_ok"]);
    expect(log).toEqual([`B:${b1}`, "probe", `B:${b2}`]); // B released the slot between postings and re-acquired it
    expect(driver.close).not.toHaveBeenCalled(); // an injected driver belongs to the caller
  });
});
