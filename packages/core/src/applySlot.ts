// One Playwright apply run at a time across every account (each run uses its own browser profile).
const g = globalThis as unknown as { __workedupApplySlot?: Promise<unknown> };

export function withApplySlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = g.__workedupApplySlot ?? Promise.resolve();
  const run = prev.then(fn, fn);
  g.__workedupApplySlot = run.catch(() => {});
  return run;
}
