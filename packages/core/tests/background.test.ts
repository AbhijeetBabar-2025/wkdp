import { afterEach, describe, expect, it, vi } from "vitest";
import { SINGLE_ACCOUNT } from "../src/account";
import { startAccountBackground, stopAllBackground } from "../src/background";
import { coreEvents } from "../src/events";
import { configureCore, resetCoreConfigForTests } from "../src/config";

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

const flush = () => new Promise<void>((r) => setImmediate(r));
function delayTimers() {
  const t = fakeTimers();
  const delays: number[] = [];
  return { ...t, delays, setTimer: (fn: () => void, ms: number) => (delays.push(ms), t.setTimer(fn)) };
}

afterEach(async () => { await stopAllBackground(); resetCoreConfigForTests(); });

describe("background", () => {
  it("stop waits for an in-flight engine tick and starts nothing after", async () => {
    const t = fakeTimers();
    let release!: () => void;
    const engineOnce = vi.fn(() => new Promise<void>((r) => (release = r)));
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t, engineOnce, syncOnce: async () => null, pollMinutes: () => 10 });
    t.fireAll();                       // first engine tick starts and hangs
    expect(engineOnce).toHaveBeenCalledTimes(1);
    let stopped = false;
    const p = stopAllBackground().then(() => (stopped = true));
    await Promise.resolve();
    expect(stopped).toBe(false);       // still waiting for the submit to finish
    release();
    await p;
    expect(stopped).toBe(true);
    expect(t.count()).toBe(0);         // the tick's reschedule was suppressed
  });

  it("a second start returns the same handle", () => {
    const t = fakeTimers();
    const deps = { ...t, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => 10 };
    expect(startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: true }, deps)).toBe(startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: true }, deps));
  });

  it("the default timers are unref'd so they never keep the process alive (P2 g)", () => {
    const spy = vi.spyOn(globalThis, "setTimeout");
    try {
      startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: true }, { syncOnce: vi.fn(async () => null), engineOnce: vi.fn(async () => {}) });
      const timers = spy.mock.results.map((r) => r.value as NodeJS.Timeout);
      expect(timers).toHaveLength(2);
      expect(timers.map((t) => t.hasRef())).toEqual([false, false]);
    } finally {
      spy.mockRestore();
    }
  });

  it("engineEnabled=false never ticks the engine", () => {
    configureCore({ flags: { headless: true, allowFileUrls: false, engineEnabled: false } });
    const t = fakeTimers();
    const engineOnce = vi.fn(async () => {});
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t, engineOnce, syncOnce: async () => null, pollMinutes: () => 10 });
    expect(t.count()).toBe(0);
    t.fireAll();
    expect(engineOnce).not.toHaveBeenCalled();
  });

  it("a backlog reschedules sync in 30 s, otherwise poll_minutes (min 2)", () => {
    const t = fakeTimers();
    const delays: number[] = [];
    const setTimer = (fn: () => void, ms: number) => (delays.push(ms), t.setTimer(fn));
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, { ...t, setTimer, engineOnce: async () => {}, syncOnce: async () => ({ remaining: 5 } as never), pollMinutes: () => 1 });
    expect(delays[0]).toBe(15_000);
    return vi.waitFor(async () => {
      t.fireAll();
      await Promise.resolve();
      expect(delays).toContain(30_000);
    });
  });

  it("a failing tick is reported and the loop continues", async () => {
    const t = fakeTimers();
    const engineOnce = vi.fn(async () => { throw new Error("boom"); });
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t, engineOnce, syncOnce: async () => null, pollMinutes: () => 10 });
    t.fireAll();
    await vi.waitFor(() => expect(t.count()).toBe(1));   // rescheduled after the failure
  });

  it("stop awaiting a hung tick does not orphan a newly started loop", async () => {
    const t1 = fakeTimers();
    let release!: () => void;
    const hung = vi.fn(() => new Promise<void>((r) => (release = r)));
    const first = startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t1, engineOnce: hung, syncOnce: async () => null, pollMinutes: () => 10 });
    t1.fireAll();
    const oldStop = stopAllBackground();
    const t2 = fakeTimers();
    const second = startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t2, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => 10 });
    expect(second).not.toBe(first);
    expect(t2.count()).toBe(1);
    release();
    await oldStop;
    expect(second.running).toBe(true);
    await stopAllBackground();
    expect(second.running).toBe(false);
    expect(t2.count()).toBe(0);
  });

  it("start, stop, start works normally", async () => {
    const t = fakeTimers();
    const deps = { ...t, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => 10 };
    const a = startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, deps);
    await stopAllBackground();
    expect(a.running).toBe(false);
    const b = startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, deps);
    expect(b).not.toBe(a);
    expect(b.running).toBe(true);
    expect(t.count()).toBe(1);
  });

  it("keeps rescheduling when pollMinutes throws (falls back to 10 min)", async () => {
    const t = delayTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, { ...t, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => { throw new Error("db not ready"); } });
    t.fireAll();
    await flush();
    expect(t.count()).toBe(1);
    expect(t.delays.at(-1)).toBe(600_000);
  });

  it("a synchronous throw from syncOnce/engineOnce still reschedules", async () => {
    const t = delayTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: true }, { ...t, engineOnce: () => { throw new Error("sync boom"); }, syncOnce: () => { throw new Error("sync boom"); }, pollMinutes: () => 10 });
    expect(() => t.fireAll()).not.toThrow();
    await flush();
    expect(t.count()).toBe(2);
  });

  it("engine first delay is 60 s and it reschedules every 15 min", async () => {
    const t = delayTimers();
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => 10 });
    expect(t.delays).toEqual([60_000]);
    t.fireAll();
    await flush();
    expect(t.delays).toEqual([60_000, 900_000]);
  });

  it("without backlog, sync reschedules at the 2-minute floor", async () => {
    const t = delayTimers();
    startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, { ...t, engineOnce: async () => {}, syncOnce: async () => ({ remaining: 0 } as never), pollMinutes: () => 1 });
    t.fireAll();
    await flush();
    expect(t.delays).toEqual([15_000, 120_000]);
  });

  it("emits a sanitised background:error when the engine tick throws", async () => {
    const t = fakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: Array<{ source: string; message: string }> = [];
    const fn = (e: { source: string; message: string }) => seen.push(e);
    coreEvents.on("background:error", fn as never);
    try {
      startAccountBackground(SINGLE_ACCOUNT, { inboxSync: false, engine: true }, { ...t, engineOnce: async () => { throw new Error("failed for a@b.co"); }, syncOnce: async () => null, pollMinutes: () => 10 });
      t.fireAll();
      await flush();
      expect(seen).toEqual([{ accountId: 0, source: "engine", message: "failed for [email]" }]);
      expect(t.count()).toBe(1);
    } finally { coreEvents.off("background:error", fn as never); }
  });

  it("emits background:error for sync failures and sync:done for a successful sync; a throwing listener doesn't stop rescheduling", async () => {
    const t = fakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const errors: string[] = [];
    const done: unknown[] = [];
    const bad = () => { throw new Error("listener bug"); };
    const onErr = (e: { source: string; message: string }) => errors.push(`${e.source}:${e.message}`);
    const onDone = (e: unknown) => done.push(e);
    coreEvents.on("background:error", bad);
    coreEvents.on("background:error", onErr as never);
    coreEvents.on("sync:done", onDone as never);
    try {
      let n = 0;
      const syncOnce = async () => {
        if (n++ === 0) throw new Error("gmail down for x@y.io");
        return { scanned: 9, remaining: 0, classified: 4, alertJobs: 0, created: 2, updated: 1, drafts: 0, review: 0, errors: [] };
      };
      startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, { ...t, engineOnce: async () => {}, syncOnce, pollMinutes: () => 10 });
      t.fireAll();
      await flush();
      expect(errors).toEqual(["inboxSync:gmail down for [email]"]);
      expect(t.count()).toBe(1);
      t.fireAll();
      await flush();
      expect(done).toEqual([{ accountId: 0, classified: 4, created: 2, updated: 1, remaining: 0 }]);
    } finally {
      coreEvents.off("background:error", bad);
      coreEvents.off("background:error", onErr as never);
      coreEvents.off("sync:done", onDone as never);
    }
  });

  it("a DB that isn't ready can't break start (baseline priming is best-effort)", () => {
    const t = fakeTimers();
    expect(() => startAccountBackground(SINGLE_ACCOUNT, { inboxSync: true, engine: false }, { ...t, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => 10 })).not.toThrow();
  });
});
