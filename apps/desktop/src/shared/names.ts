// The named calls the window may make. The bridge (preload) forwards only these, and the main
// process's handler table must have exactly these keys (checked by the compiler in api.ts).
export const API_NAMES = [
  "status", "postings", "needsYou", "favorites", "answers", "prefs", "setup",
  "checkNow", "setPaused", "endDryRun", "queue", "skip", "markApplied", "dismiss",
  "addFavorite", "removeFavorite", "toggleFavorite", "saveAnswers", "savePrefs", "saveSources", "saveAiCap",
  "saveSecret", "saveSettings", "pickResume", "setDefaultResume", "openLink",
  "gmail", "saveGoogleClient", "connectGmail", "disconnectGmail", "syncInbox",
  "terms", "acceptTerms", "history", "openLicenses", "recheckAi",
] as const;
export type ApiName = (typeof API_NAMES)[number];
/** Calls that only read: after any other call succeeds, the window is told to reload. */
export const READS: readonly ApiName[] = ["status", "postings", "needsYou", "favorites", "answers", "prefs", "setup", "openLink", "gmail", "terms", "history", "openLicenses"];
export type ApiReply = { ok: true; data: unknown } | { ok: false; message: string };
