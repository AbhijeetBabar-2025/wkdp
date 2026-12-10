import type { Account } from "./account";
import { activeAccounts, revokeSession, sessionAccountId } from "./accounts";
import { runningAccounts, startAccountBackground, stopAccountBackground, type BackgroundDeps, type BackgroundHandle } from "./background";
import { closeAccountDb } from "./db";
import { forgetNeedsYou } from "./events";

/** After a sign-in: start this account's inbox sync and auto-apply engine (engine still gated by AUTO_APPLY_ENABLED). */
export function startAccount(account: Account, deps?: Partial<BackgroundDeps>): BackgroundHandle {
  return startAccountBackground(account, { inboxSync: true, engine: true }, deps);
}

/**
 * Revoke a session. On the account's last session: stop its background (waits for an in-flight submit),
 * then close its DB — unless the account signed back in while the stop was pending.
 */
export async function signOut(token: string) {
  const r = revokeSession(token);
  if (r?.lastSession) await stopSignedOut(r.accountId);
  else if (!r) {
    // An expired (or already revoked) token: still stop its account if nobody else is signed in to it.
    const id = sessionAccountId(token);
    if (id !== null && !activeAccounts().some((a) => a.id === id)) await stopSignedOut(id);
  }
  return r;
}

/** Stop an account with no live session: wait for its in-flight work, then close its DB — unless it signed back in meanwhile. */
async function stopSignedOut(accountId: number) {
  await stopAccountBackground(accountId);
  if (runningAccounts().includes(accountId)) return;
  closeAccountDb(accountId);
  forgetNeedsYou(accountId);
}

const SWEEP_MS = 60_000;
const gs = globalThis as unknown as { __offerwardSessionSweep?: unknown; __offerwardSweeping?: boolean };

/** Accounts whose background is running but whose sessions have all expired: stop them like a last sign-out. */
export async function sweepSignedOut(now = new Date()): Promise<number[]> {
  const live = new Set(activeAccounts(now).map((a) => a.id));
  const ids = runningAccounts().filter((id) => !live.has(id));
  await Promise.all(ids.map(stopSignedOut));
  return ids;
}

/**
 * Server start: sweep for expired sessions every minute (once per process; the timer never keeps it alive).
 * It runs from its own timer, never from inside an account's tick, so waiting for that tick can't deadlock.
 */
export function startSessionSweep(): unknown {
  if (gs.__offerwardSessionSweep) return gs.__offerwardSessionSweep;
  const t = setInterval(() => {
    if (gs.__offerwardSweeping) return;                   // the previous sweep is still waiting for a tick
    gs.__offerwardSweeping = true;
    sweepSignedOut()
      .catch((err) => console.error("[job-hunt] session sweep failed; retrying next minute:", err instanceof Error ? err.message : err))
      .finally(() => (gs.__offerwardSweeping = false));
  }, SWEEP_MS);
  t.unref();
  gs.__offerwardSessionSweep = t;
  return t;
}

/** Server start: resume background work for everyone still signed in. */
export function resumeActiveAccounts(deps?: Partial<BackgroundDeps>): number {
  const accounts = activeAccounts();
  for (const a of accounts) startAccount(a, deps);
  return accounts.length;
}
