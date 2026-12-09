import { all, get, run } from "../db";

export type BankField = { key: string; label: string; options?: string[]; default?: string; essential?: boolean; group: "contact" | "work" | "eligibility" | "eeo" | "consent" };

const YES_NO = ["Yes", "No"];
const DECLINE = "Decline to self-identify";

/** Answers safe to show an AI: everything except the voluntary self-identification fields (group "eeo").
 * Those are filled locally from the bank, never sent to the AI provider (data minimisation). */
export function answersForAi(answers: Record<string, string>): Record<string, string> {
  const selfId = new Set(BANK_FIELDS.filter((f) => f.group === "eeo").map((f) => f.key));
  return Object.fromEntries(Object.entries(answers).filter(([k, v]) => v && !selfId.has(k)));
}

export const BANK_FIELDS: BankField[] = [
  { key: "first_name", label: "First name", essential: true, group: "contact" },
  { key: "last_name", label: "Last name", essential: true, group: "contact" },
  { key: "email", label: "Email", essential: true, group: "contact" },
  { key: "phone", label: "Phone", essential: true, group: "contact" },
  { key: "city", label: "Current location (city, state)", group: "contact" },
  { key: "country", label: "Country of residence", default: "United States", group: "contact" },
  { key: "linkedin_url", label: "LinkedIn URL", group: "contact" },
  { key: "github_url", label: "GitHub URL", group: "contact" },
  { key: "portfolio_url", label: "Portfolio / website", group: "contact" },
  { key: "current_company", label: "Current or most recent employer", group: "work" },
  { key: "current_title", label: "Current or most recent job title", group: "work" },
  { key: "work_auth_us", label: "Authorized to work in the United States?", options: YES_NO, essential: true, group: "eligibility" },
  { key: "needs_sponsorship_now", label: "Need visa sponsorship now?", options: YES_NO, essential: true, group: "eligibility" },
  { key: "needs_sponsorship_future", label: "Will need visa sponsorship in the future?", options: YES_NO, essential: true, group: "eligibility" },
  { key: "willing_to_relocate", label: "Willing to relocate?", options: YES_NO, group: "work" },
  { key: "remote_preference", label: "Work arrangement preference", options: ["Remote", "Hybrid", "Onsite", "Any"], default: "Any", group: "work" },
  { key: "salary_min", label: "Minimum base salary (number)", group: "work" },
  { key: "salary_currency", label: "Salary currency", default: "USD", group: "work" },
  { key: "start_date", label: "Earliest start date", default: "Two weeks after offer", group: "work" },
  { key: "how_did_you_hear", label: "How did you hear about us?", default: "Company website", group: "work" },
  { key: "gender", label: "Gender (voluntary)", default: DECLINE, group: "eeo" },
  { key: "race_ethnicity", label: "Race / ethnicity (voluntary)", default: DECLINE, group: "eeo" },
  { key: "veteran_status", label: "Veteran status (voluntary)", default: DECLINE, group: "eeo" },
  { key: "disability_status", label: "Disability status (voluntary)", default: DECLINE, group: "eeo" },
  { key: "ack_privacy_notice", label: "OK to acknowledge employers' applicant privacy notices?", options: YES_NO, group: "consent" },
  { key: "certify_accurate", label: "OK to certify my application information is accurate?", options: YES_NO, group: "consent" },
];

export function getAnswers(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of BANK_FIELDS) out[f.key] = f.default ?? "";
  for (const r of all<{ key: string; value: string }>("SELECT key, value FROM answers")) out[r.key] = r.value;
  return out;
}

export function setAnswer(key: string, value: string) {
  if (!BANK_FIELDS.some((f) => f.key === key)) throw new Error(`Unknown answer key: ${key}`);
  run(
    "INSERT INTO answers(key, value, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    key,
    value.trim(),
    new Date().toISOString(),
  );
}

export function missingEssentials(): string[] {
  const a = getAnswers();
  return BANK_FIELDS.filter((f) => f.essential && !a[f.key]).map((f) => f.key);
}

/** Fill name/email from the signed-in profile where the bank is still empty. */
export function seedAnswersFromProfile() {
  const u = get<{ name: string; email: string | null }>("SELECT name, email FROM user LIMIT 1");
  if (!u) return;
  const a = getAnswers();
  const [first, ...rest] = u.name.trim().split(/\s+/);
  if (!a.first_name && first && first !== "Me") setAnswer("first_name", first);
  if (!a.last_name && rest.length) setAnswer("last_name", rest.join(" "));
  if (!a.email && u.email) setAnswer("email", u.email);
}
