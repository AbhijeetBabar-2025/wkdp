// One Playwright apply run at a time across every account (each run uses its own browser profile).
const g = globalThis as unknown as { __offerwardApplySlot?: Promise<unknown> };

export function withApplySlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = g.__offerwardApplySlot ?? Promise.resolve();
  const run = prev.then(fn, fn);
  g.__offerwardApplySlot = run.catch(() => {});
  return run;
}
