// Pure status logic — no DB access, so it can be unit tested.

export const STATUSES = ["contacted", "applied", "interviewing", "offer", "rejected"] as const;
export type Status = (typeof STATUSES)[number];

export const EMAIL_TYPES = [
  "confirmation",
  "rejection",
  "interview",
  "recruiter_outreach",
  "offer",
  "other",
] as const;
export type EmailType = (typeof EMAIL_TYPES)[number];

export const STATUS_LABEL: Record<Status | "ghosted", string> = {
  contacted: "Recruiter ping",
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offer 💰",
  rejected: "Buried 🪦",
  ghosted: "Ghosted 👻",
};

const GHOST_DAYS = 30;

/** "Ghosted" is derived, never stored: applied with no activity for 30 days. */
export function displayStatus(status: Status, lastActivityAt: string, now = new Date()): Status | "ghosted" {
  if (status !== "applied") return status;
  const last = new Date(lastActivityAt.replace(" ", "T") + (lastActivityAt.endsWith("Z") ? "" : "Z"));
  const days = (now.getTime() - last.getTime()) / 86_400_000;
  return days > GHOST_DAYS ? "ghosted" : status;
}

/** Status a brand-new application gets from the email that created it. */
export function initialStatus(type: EmailType): Status | null {
  switch (type) {
    case "confirmation":
      return "applied";
    case "rejection":
      return "rejected";
    case "interview":
      return "interviewing";
    case "offer":
      return "offer";
    case "recruiter_outreach":
      return "contacted";
    default:
      return null;
  }
}

/**
 * Decide the new status for an existing application after an email arrives.
 * Returns null when the status should not change.
 * - Manual status always wins (the email is only logged on the timeline).
 * - Offer beats everything; rejection beats everything except offer.
 * - Interview advances contacted/applied; confirmation advances contacted.
 */
export function nextStatus(current: Status, source: "auto" | "manual", type: EmailType): Status | null {
  if (source === "manual") return null;
  let target: Status | null = null;
  switch (type) {
    case "offer":
      target = "offer";
      break;
    case "rejection":
      target = current === "offer" ? null : "rejected";
      break;
    case "interview":
      target = current === "contacted" || current === "applied" ? "interviewing" : null;
      break;
    case "confirmation":
      target = current === "contacted" ? "applied" : null;
      break;
    default:
      target = null;
  }
  return target && target !== current ? target : null;
}
