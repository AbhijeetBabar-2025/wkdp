import type { CoreEvents } from "@offerward/core/events";
import { sanitizeError } from "@offerward/core/events";

// Core events → macOS notifications. Pure, so the wording and the "when" are tested without Electron.

export type Notice = { title: string; body: string };

const TITLES: Partial<Record<CoreEvents["apply:outcome"]["result"], string>> = {
  submitted: "Applied",
  dry_run_ok: "Filled (dry run)",
  needs_you: "Needs you",
  check_manually: "Check manually",
};

/** Skipped and failed runs stay quiet: they show in the app, and a failure retries on its own. */
export function outcomeNotice(e: CoreEvents["apply:outcome"]): Notice | null {
  const title = TITLES[e.result];
  if (!title) return null;
  const job = `${e.title} at ${e.company}`.slice(0, 120);
  return { title, body: e.reason ? `${job}: ${sanitizeError(e.reason)}`.slice(0, 240) : job };
}

/** Only when more postings need the person than before. */
export function needsYouNotice(prev: number | undefined, count: number): Notice | null {
  if (prev === undefined || count <= prev) return null;
  return { title: "Offerward needs you", body: count === 1 ? "1 job is waiting for you." : `${count} jobs are waiting for you.` };
}

/** The menu-bar title: the Needs-you count, or nothing. */
export const trayTitle = (count: number) => (count > 0 ? ` ${count}` : "");
