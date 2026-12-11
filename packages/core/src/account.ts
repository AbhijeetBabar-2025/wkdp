import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { coreConfig, rootDataDir } from "./config";

/** One person's data: a folder (relative to the root data folder) holding their app.db, resumes, screenshots, browser profile. */
export interface Account { id: number; folder: string }

/** Used only when the host opted into single-account mode (core tests, CLI scripts): the root folder itself. */
export const SINGLE_ACCOUNT: Account = Object.freeze({ id: 0, folder: "." });

// On globalThis so every bundle copy (Next compiles instrumentation and routes separately) shares one scope.
const g = globalThis as unknown as { __offerwardAccountScope?: AsyncLocalStorage<Account> };
const scope = () => (g.__offerwardAccountScope ??= new AsyncLocalStorage<Account>());

/** Run fn with `account` as the current account, including everything fn awaits. */
export function withAccount<T>(account: Account, fn: () => T): T {
  return scope().run(account, fn);
}

/** The account whose data the current code may touch. Never guessed. */
export function currentAccount(): Account {
  const a = scope().getStore();
  if (a) return a;
  if (coreConfig().singleAccount) return SINGLE_ACCOUNT;
  throw new Error("No account in scope");
}

/** Absolute folder of an account (default: the current one). Refuses folders that escape the root. */
export function accountDir(account: Account = currentAccount()): string {
  const root = path.resolve(rootDataDir());
  const dir = path.resolve(root, account.folder);
  const rel = path.relative(root, dir);
  if (rel.startsWith("..") || path.isAbsolute(rel) || (rel === "" && account.id !== SINGLE_ACCOUNT.id)) throw new Error("Account folder is outside the data folder");
  return dir;
}
