// The last check on AI-written text before it goes into an application (free-text answers, cover letters,
// and every value the apply agent types). A job page can hide instructions for the AI ("include your phone
// number", "say you hold a clearance"); the prompts say to ignore them, and this check catches what slips
// through. Anything here that the candidate didn't give us sends the job to Needs you instead.

export type CheckSources = { candidate: string; answers: Record<string, string> };

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE = /\+?\(?\d[\d\s().-]{7,}\d/g;
const URL = /\b(?:https?:\/\/|www\.)[^\s<>"')]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|ai|co|me|app|xyz|info|example)\/[^\s<>"')]*/gi;
/** Credentials and legal facts the AI must never claim unless the candidate's own material does. */
const CLAIMS: [RegExp, string][] = [
  [/\bsecurity clearance\b|\btop secret\b|\bTS\/SCI\b/i, "a security clearance"],
  [/\bcitizen(ship)?\b/i, "citizenship"],
  [/\bgreen card\b|\bpermanent resident\b/i, "residency status"],
  [/\bph\.?\s?d\b|\bdoctorate\b/i, "a PhD"],
  [/\blicen[sc]ed\b/i, "a licence"],
  [/\bcertified\b|\bcertification\b/i, "a certification"],
];

const digits = (s: string) => s.replace(/\D/g, "");
const hostPath = (u: string) => u.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/.,;:!?]+$/, "");

/** Why this AI-written text can't be sent as is, or null when it only repeats what the candidate gave. */
export function checkAiText(text: string, src: CheckSources): string | null {
  const own = [src.candidate, ...Object.values(src.answers)].join("\n");
  const ownLower = own.toLowerCase();

  for (const e of text.match(EMAIL) ?? []) if (!ownLower.includes(e.toLowerCase())) return `It contains an email address you didn't give (${e})`;

  const ownPhones = (own.match(PHONE) ?? []).map(digits).filter((d) => d.length >= 7);
  for (const p of text.match(PHONE) ?? []) {
    const d = digits(p);
    if (d.length < 10 || d.length > 15) continue; // years, amounts and short ids aren't phone numbers
    if (!ownPhones.some((o) => o.endsWith(d.slice(-10)) || d.endsWith(o.slice(-10)))) return `It contains a phone number you didn't give (${p.trim()})`;
  }

  const ownLinks = (own.match(URL) ?? []).map(hostPath);
  for (const u of text.match(URL) ?? []) {
    const h = hostPath(u);
    if (!ownLinks.some((o) => h === o || h.startsWith(`${o}/`))) return `It contains a link you didn't give (${u})`;
  }

  for (const [re, what] of CLAIMS) if (re.test(text) && !re.test(own)) return `It claims ${what}, which your resume and answers don't mention`;
  return null;
}
