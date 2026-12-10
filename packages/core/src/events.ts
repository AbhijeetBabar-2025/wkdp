import type { ApplyResult } from "./apply/engine";
import { currentAccount } from "./account";
import { get } from "./db";

export type CoreEvents = {
  "apply:outcome": { accountId: number; postingId: number; company: string; title: string; result: ApplyResult; reason: string };
  "needsYou:changed": { accountId: number; count: number };
  "sync:done": { accountId: number; classified: number; created: number; updated: number; remaining: number };
  "background:error": { accountId: number; source: "inboxSync" | "engine"; message: string };
};
type Name = keyof CoreEvents;
type Fn<K extends Name> = (e: CoreEvents[K]) => void;

const g = globalThis as unknown as { __offerwardEvents?: Map<Name, Set<Fn<Name>>>; __offerwardNeedsYou?: Map<number, number> };
const map = () => (g.__offerwardEvents ??= new Map());

export const coreEvents = {
  on<K extends Name>(name: K, fn: Fn<K>) {
    if (!map().has(name)) map().set(name, new Set());
    map().get(name)!.add(fn as Fn<Name>);
  },
  off<K extends Name>(name: K, fn: Fn<K>) {
    map().get(name)?.delete(fn as Fn<Name>);
  },
  emit<K extends Name>(name: K, e: CoreEvents[K]) {
    for (const fn of [...(map().get(name) ?? [])]) {
      try {
        fn(e);
      } catch (err) {
        console.error(`[core] ${name} listener failed:`, err instanceof Error ? sanitizeError(err.message) : "unknown");
      }
    }
  },
};

const NANP = String.raw`(?<!\d)(?:\+1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\d)`;
const INTL = String.raw`\+\d(?:[ .()-]?\d){7,14}(?!\d)`;
const PHONE = new RegExp(`${NANP}|${INTL}`, "g");

export function sanitizeError(message: string): string {
  return message
    .replace(/\bsk-[A-Za-z0-9_-]{20,}/g, "[key]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [token]")
    .replace(/\/(?:Users|home)\/[^/\s]+\//g, "~/")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/https?:\/\/[^\s?#]+[?#]\S*/gi, (u) => u.slice(0, u.search(/[?#]/)) + "?[redacted]")
    .replace(PHONE, "[phone]")
    .slice(0, 300);
}

export function needsYouCount(): number {
  return get<{ n: number }>("SELECT COUNT(*) n FROM postings WHERE state IN ('needs_you','check_manually')")!.n;
}

// Needs-you baseline per account id.
const baselines = () => (g.__offerwardNeedsYou ??= new Map<number, number>());

/** Call after any posting state change; emits only when the current account's count actually changed. */
export function notifyNeedsYou() {
  const id = currentAccount().id;
  const n = needsYouCount();
  const prev = baselines().get(id);
  if (prev === n) return;
  baselines().set(id, n);
  if (prev !== undefined) coreEvents.emit("needsYou:changed", { accountId: id, count: n });
}

/** Record the current account's count as its baseline without emitting. No-op if a baseline already exists. */
export function primeNeedsYou() {
  const id = currentAccount().id;
  if (!baselines().has(id)) baselines().set(id, needsYouCount());
}

/** Drop an account's baseline (on its last sign-out). */
export function forgetNeedsYou(accountId: number) {
  baselines().delete(accountId);
}
