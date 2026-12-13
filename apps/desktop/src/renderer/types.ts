export type PostingView = {
  id: number; company: string; title: string; location: string | null; remote: boolean; ats: string;
  state: string; reason: string | null; score: number | null; mode: "dry_run" | "live" | null; updatedAt: string;
  link: string | null; canApply: boolean;
};
export type Status = {
  paused: boolean; dryRun: boolean; dryRunDaysLeft: number; digest: Record<string, number>; needsYou: number;
  missing: string[]; aiReady: boolean; aiLimit: boolean; hasResume: boolean; followed: number; setupDone: boolean; termsAccepted: boolean;
};
export type Favorite = { id: number; company: string; careers_url: string; ats: string; board: string; enabled: number; last_checked_at: string | null; last_error: string | null };
export type BankField = { key: string; label: string; options?: string[]; essential?: boolean; group: string };
export type Setup = {
  provider: "claude" | "lmstudio"; aiLabel: string; aiReady: boolean; secrets: Record<string, boolean>;
  found: { local: { kind: "lmstudio" | "ollama"; url: string; model: string } | null; claudeSignIn: boolean };
  settings: Record<string, string>; problem: string | null; resumes: { id: number; filename: string; isDefault: boolean }[];
};
export type Terms = { title: string; points: string[]; version: string; accepted: boolean };
export type Run = {
  id: number; postingId: number; startedAt: string; finishedAt: string | null; company: string; title: string;
  site: string | null; mode: string; result: string | null; reason: string | null; verdict: string | null; verdictReason: string | null;
};
export type Gmail = { configured: boolean; account: string | null; lastSync: string | null; connecting: boolean };
export type Prefs = {
  values: Record<string, string>; bounds: Record<string, [number, number]>; feeds: string[]; enabledFeeds: string[];
  discoverCompanies: boolean; aiCap: string; monthSpend: number;
};
