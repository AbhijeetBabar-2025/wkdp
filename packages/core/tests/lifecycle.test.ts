import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentAccount, withAccount } from "../src/account";
import { configureCore } from "../src/config";
import { db } from "../src/db";
import { createSession, findOrCreateAccount } from "../src/accounts";
import { runningAccounts, startAccountBackground, stopAllBackground } from "../src/background";
import { resumeActiveAccounts, signOut, startAccount, startSessionSweep, sweepSignedOut } from "../src/lifecycle";
import { coreEvents } from "../src/events";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-life-"));
beforeAll(() => { vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", ""); configureCore({ dataDir: root }); });
afterEach(async () => { await stopAllBackground(); });

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let n = 0;
  return {
    setTimer: (fn: () => void) => (pending.set(++n, fn), n),
    clearTimer: (t: unknown) => void pending.delete(t as number),
    fireAll: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((f) => f()); },
    count: () => pending.size,
  };
}
const quiet = (t: ReturnType<typeof fakeTimers>, extra: object = {}) => ({ ...t, syncOnce: async () => null, engineOnce: async () => {}, pollMinutes: () => 10, ...extra });

describe("per-account background", () => {
  it("ticks run inside their account's scope, even from a timer callback", async () => {
    const a = findOrCreateAccount({ email: "tick-a@example.com", provider: "google" });
    const b = findOrCreateAccount({ email: "tick-b@example.com", provider: "google" });
    const t = fakeTimers();
    const seen: number[] = [];
    const syncOnce = async () => { await new Promise((r) => setTimeout(r, 0)); seen.push(currentAccount().id); return null; };
    startAccountBackground(a, { inboxSync: true, engine: false }, quiet(t, { syncOnce }));
    startAccountBackground(b, { inboxSync: true, engine: false }, quiet(t, { syncOnce }));
    t.fireAll();
    await vi.waitFor(() => expect(seen.sort()).toEqual([a.id, b.id].sort()));
  });

  it("signOut waits for in-flight work and closes only that account", async () => {
    const a = findOrCreateAccount({ email: "out-a@example.com", provider: "google" });
    const b = findOrCreateAccount({ email: "out-b@example.com", provider: "google" });
    const token = createSession(a.id).token;
    const bConn = withAccount(b, () => db());
    const aConn = withAccount(a, () => db());
    const t = fakeTimers();
    let release!: () => void;
    const engineOnce = () => new Promise<void>((r) => (release = r));
    startAccountBackground(a, { inboxSync: false, engine: true }, quiet(t, { engineOnce }));
    startAccountBackground(b, { inboxSync: false, engine: true }, quiet(t));
    t.fireAll();                                          // a's engine tick starts and hangs (a submit in progress)
    let done = false;
    const p = signOut(token).then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBe(false);                             // still waiting for the submit
    release();
    expect(await p).toEqual({ accountId: a.id, lastSession: true });
    expect(runningAccounts()).toEqual([b.id]);
    expect(withAccount(b, () => db())).toBe(bConn);       // b untouched
    // a was closed (reopens fresh). Compared by identity: vitest's not.toBe deep-compares on mismatch,
    // and reading a closed DatabaseSync's getters throws "database is not open".
    expect(aConn.isOpen).toBe(false);
    expect(withAccount(a, () => db()) === aConn).toBe(false);
  });

  it("signing out one of two sessions keeps the account running", async () => {
    const a = findOrCreateAccount({ email: "two-sess@example.com", provider: "google" });
    const s1 = createSession(a.id).token;
    createSession(a.id);
    startAccount(a, quiet(fakeTimers()));
    expect(await signOut(s1)).toEqual({ accountId: a.id, lastSession: false });
    expect(runningAccounts()).toContain(a.id);
  });

  it("resumeActiveAccounts restarts background for accounts with live sessions after a restart", () => {
    const live = findOrCreateAccount({ email: "restart@example.com", provider: "linkedin" });
    createSession(live.id);
    const none = findOrCreateAccount({ email: "nosession@example.com", provider: "linkedin" });
    const deps = quiet(fakeTimers());
    const n = resumeActiveAccounts(deps);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(runningAccounts()).toContain(live.id);
    expect(runningAccounts()).not.toContain(none.id);
    const before = [...runningAccounts()].sort();
    const handle = startAccount(live, deps);              // already running: the existing handle
    resumeActiveAccounts(deps);                           // a second resume starts no duplicate loops
    expect([...runningAccounts()].sort()).toEqual(before);
    expect(startAccount(live, deps)).toBe(handle);
  });

  it("an account that signs back in while its stop is pending keeps its database open", async () => {
    const a = findOrCreateAccount({ email: "back-in@example.com", provider: "google" });
    const token = createSession(a.id).token;
    const aConn = withAccount(a, () => db());
    const t = fakeTimers();
    let release!: () => void;
    startAccountBackground(a, { inboxSync: false, engine: true }, quiet(t, { engineOnce: () => new Promise<void>((r) => (release = r)) }));
    t.fireAll();                                          // a tick is in flight
    const out = signOut(token);                           // last session: the stop waits for the tick
    await new Promise((r) => setTimeout(r, 0));
    createSession(a.id);                                  // signs back in meanwhile
    const again = startAccount(a, quiet(fakeTimers()));
    release();
    expect(await out).toEqual({ accountId: a.id, lastSession: true });
    expect(again.running).toBe(true);
    expect(runningAccounts()).toContain(a.id);
    expect(aConn.isOpen).toBe(true);                      // not closed under the new sign-in
    expect(withAccount(a, () => db()) === aConn).toBe(true);
  });

  it("background errors carry the account id", async () => {
    const a = findOrCreateAccount({ email: "err@example.com", provider: "google" });
    const t = fakeTimers();
    const got: Array<{ accountId: number; message: string }> = [];
    const fn = (e: { accountId: number; message: string }) => got.push(e);
    coreEvents.on("background:error", fn);
    startAccountBackground(a, { inboxSync: false, engine: true }, quiet(t, { engineOnce: async () => { throw new Error("failed for x@y.co"); } }));
    t.fireAll();
    await vi.waitFor(() => expect(got).toEqual([{ accountId: a.id, source: "engine", message: "failed for [email]" }]));
    coreEvents.off("background:error", fn);
  });
});

describe("I2: background stops when sessions expire", () => {
  const longAgo = () => new Date(Date.now() - 31 * 86_400_000);   // a 30-day session created then has expired

  it("the sweep stops and closes an account whose only session expired", async () => {
    const a = findOrCreateAccount({ email: "expired@example.com", provider: "google" });
    createSession(a.id, longAgo());
    const aConn = withAccount(a, () => db());
    startAccount(a, quiet(fakeTimers()));
    expect(await sweepSignedOut()).toEqual([a.id]);
    expect(runningAccounts()).not.toContain(a.id);
    expect(aConn.isOpen).toBe(false);
  });

  it("the sweep leaves an account with another live session alone", async () => {
    const a = findOrCreateAccount({ email: "half-expired@example.com", provider: "google" });
    createSession(a.id, longAgo());
    createSession(a.id);
    const aConn = withAccount(a, () => db());
    startAccount(a, quiet(fakeTimers()));
    expect(await sweepSignedOut()).toEqual([]);
    expect(runningAccounts()).toContain(a.id);
    expect(aConn.isOpen).toBe(true);
  });

  it("the sweep waits for the in-flight tick before closing", async () => {
    const a = findOrCreateAccount({ email: "expired-busy@example.com", provider: "google" });
    createSession(a.id, longAgo());
    const aConn = withAccount(a, () => db());
    const t = fakeTimers();
    let release!: () => void;
    startAccountBackground(a, { inboxSync: false, engine: true }, quiet(t, { engineOnce: () => new Promise<void>((r) => (release = r)) }));
    t.fireAll();
    let done = false;
    const p = sweepSignedOut().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBe(false);
    expect(aConn.isOpen).toBe(true);
    release();
    await p;
    expect(aConn.isOpen).toBe(false);
  });

  it("logout with an expired token still stops that account if it has no other live session", async () => {
    const a = findOrCreateAccount({ email: "late-logout@example.com", provider: "google" });
    const stale = createSession(a.id, longAgo()).token;
    const aConn = withAccount(a, () => db());
    startAccount(a, quiet(fakeTimers()));
    await signOut(stale);
    expect(runningAccounts()).not.toContain(a.id);
    expect(aConn.isOpen).toBe(false);
  });

  it("logout with an expired token leaves an account that is still signed in elsewhere running", async () => {
    const a = findOrCreateAccount({ email: "late-logout-2@example.com", provider: "google" });
    const stale = createSession(a.id, longAgo()).token;
    createSession(a.id);
    startAccount(a, quiet(fakeTimers()));
    await signOut(stale);
    expect(runningAccounts()).toContain(a.id);
  });

  it("startSessionSweep runs once on an unref'd interval", () => {
    const first = startSessionSweep();
    try {
      expect(startSessionSweep()).toBe(first);           // a second call starts no second timer
      expect((first as NodeJS.Timeout).hasRef()).toBe(false);
    } finally {
      clearInterval(first as NodeJS.Timeout);
      (globalThis as { __offerwardSessionSweep?: unknown }).__offerwardSessionSweep = undefined;
    }
  });
});
