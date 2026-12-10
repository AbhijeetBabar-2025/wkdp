import { withAccount, type Account } from "./account";
import { coreConfig } from "./config";
import { getSetting } from "./db";
import { coreEvents, primeNeedsYou, sanitizeError } from "./events";
import type { SyncResult } from "./sync";

export interface BackgroundDeps {
  syncOnce(): Promise<SyncResult | null>;
  engineOnce(): Promise<void>;
  pollMinutes(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
}
export interface BackgroundHandle { readonly running: boolean }

const ENGINE_MS = 15 * 60_000;
const ENGINE_FIRST_MS = 60_000;
const SYNC_FIRST_MS = 15_000;
const BACKLOG_MS = 30_000;

const defaultDeps: BackgroundDeps = {
  async syncOnce() {
    const { gmailAccount } = await import("./gmail");
    if (!gmailAccount()) return null;
    const { syncNow } = await import("./sync");
    const r = await syncNow();
    if (r.classified) console.log(`[job-hunt] sync: ${r.classified} new, +${r.created} apps, ${r.updated} updated, ${r.drafts} drafts, ${r.remaining} left`);
    return r;
  },
  async engineOnce() {
    const { engineTick } = await import("./engine/pipeline");
    await engineTick();
  },
  // db.ts opens the database only when db() is called, so this static import is safe on load.
  pollMinutes: () => Number(getSetting("poll_minutes")) || 10,
  // Unref'd: pending ticks never keep a host process (a CLI script, the desktop main) alive.
  setTimer: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimer: (t) => clearTimeout(t as NodeJS.Timeout),
};

type State = { account: Account; handle: BackgroundHandle & { running: boolean }; stopping: boolean; stopped: Promise<void>; signalStop: () => void; timers: Set<unknown>; inflight: Set<Promise<unknown>>; deps: BackgroundDeps };
const g = globalThis as unknown as { __offerwardBackgrounds?: Map<number, State> };
const states = () => (g.__offerwardBackgrounds ??= new Map<number, State>());

/** Start one account's inbox sync and engine. Every tick re-enters that account's scope, even from a timer callback. */
export function startAccountBackground(account: Account, opts: { inboxSync: boolean; engine: boolean }, deps: Partial<BackgroundDeps> = {}): BackgroundHandle {
  const existing = states().get(account.id);
  if (existing && !existing.stopping) return existing.handle;
  try {
    withAccount(account, () => primeNeedsYou());
  } catch (err) {
    // Not fatal: without a baseline the first needs-you change only records it instead of notifying.
    console.error(`[job-hunt] needs-you baseline for ${account.folder} failed at start (first change will only record it):`, err instanceof Error ? err.message : err);
  }
  const d: BackgroundDeps = { ...defaultDeps, ...deps };
  let signalStop!: () => void;
  const stopped = new Promise<void>((r) => (signalStop = r));
  const s: State = { account, handle: { running: true }, stopping: false, stopped, signalStop, timers: new Set(), inflight: new Set(), deps: d };
  states().set(account.id, s);

  const schedule = (fn: () => void, ms: number) => {
    if (s.stopping) return;
    const t = d.setTimer(() => { s.timers.delete(t); fn(); }, ms);
    s.timers.add(t);
  };
  const track = <T>(p: Promise<T>) => { s.inflight.add(p); p.finally(() => s.inflight.delete(p)).catch(() => {}); return p; };

  const msg = (err: unknown) => (err instanceof Error ? err.message : err);
  if (opts.inboxSync) {
    const tick = () => {
      track(withAccount(account, async () => {
        let backlog = false;
        try {
          const r = await d.syncOnce();
          backlog = !!r && r.remaining > 0;
          if (r) coreEvents.emit("sync:done", { accountId: account.id, classified: r.classified, created: r.created, updated: r.updated, remaining: r.remaining });
        } catch (err) {
          console.error("[job-hunt] sync failed:", msg(err));
          coreEvents.emit("background:error", { accountId: account.id, source: "inboxSync", message: sanitizeError(String(msg(err))) });
        }
        let next = 10 * 60_000;
        try {
          next = backlog ? BACKLOG_MS : Math.max(2, d.pollMinutes()) * 60_000;
        } catch (err) {
          console.error("[job-hunt] poll interval unavailable:", msg(err));
        }
        schedule(tick, next);
      }));
    };
    schedule(tick, SYNC_FIRST_MS);
  }
  if (opts.engine && coreConfig().flags.engineEnabled) {
    const tick = () => {
      track(withAccount(account, async () => {
        try {
          await d.engineOnce();
        } catch (err) {
          console.error("[job-hunt] engine failed:", msg(err));
          coreEvents.emit("background:error", { accountId: account.id, source: "engine", message: sanitizeError(String(msg(err))) });
        }
        schedule(tick, ENGINE_MS);
      }));
    };
    schedule(tick, ENGINE_FIRST_MS);
  }
  return s.handle;
}

/** Cancel this account's pending ticks, wait for running ones (a submit is never cut off), start nothing after. */
export async function stopAccountBackground(accountId: number): Promise<void> {
  const s = states().get(accountId);
  if (!s) return;
  s.stopping = true;
  s.signalStop();                                         // wakes a polite pause so the in-flight tick ends sooner
  for (const t of s.timers) s.deps.clearTimer(t);
  s.timers.clear();
  await Promise.allSettled([...s.inflight]);
  s.handle.running = false;
  if (states().get(accountId) === s) states().delete(accountId);
}

/** Stop every account's background work (server shutdown, tests). */
export async function stopAllBackground(): Promise<void> {
  await Promise.all([...states().keys()].map(stopAccountBackground));
}

/** True while this account's background is stopping (its last session signed out): queued applies must not start. */
export function accountStopping(accountId: number): boolean {
  return states().get(accountId)?.stopping === true;
}

/** Resolves once this account's background starts stopping; never, if it has no background running. */
export function untilAccountStopping(accountId: number): Promise<void> {
  return states().get(accountId)?.stopped ?? new Promise<void>(() => {});
}

/** Accounts whose background work is running and not stopping. */
export function runningAccounts(): number[] {
  return [...states().entries()].filter(([, s]) => !s.stopping).map(([id]) => id);
}
