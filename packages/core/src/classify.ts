import { z } from "zod";
import { json, provider } from "./llm";
import { EMAIL_TYPES } from "./status";
import type { ParsedMessage } from "./gmail";
import { UNTRUSTED_TEXT_RULE } from "./untrusted";

export const ClassificationSchema = z.object({
  type: z.enum(EMAIL_TYPES),
  company: z.string().describe("Hiring company name, not the ATS vendor (e.g. 'Stripe', not 'Greenhouse'). Empty string if unknown."),
  role: z.string().describe("Job title if mentioned, else empty string."),
  confidence: z.number().describe("0 to 1"),
  summary: z.string().describe("One short sentence describing the email."),
});
export type Classification = z.infer<typeof ClassificationSchema>;

export const CLASSIFY_SYSTEM = `You triage a job seeker's inbox. Classify ONE email about the job seeker's own job search.

Types:
- confirmation: an application was received/submitted ("thanks for applying", "we received your application").
- rejection: the company is not moving forward with the job seeker.
- interview: an invitation to schedule, or details of, an interview / phone screen / assessment.
- recruiter_outreach: a recruiter or hiring manager personally reaching out about a role (not a mass newsletter).
- offer: a job offer.
- other: job alerts, newsletters, marketing, digests, LinkedIn notifications, anything else.

Rules:
- The company is the employer. If sent via an ATS (Greenhouse, Lever, Workday, Ashby…), read the employer from the body/subject.
- Give the company's plain name ("Databricks"), never an email domain ("databricks.com"), a person's name, or a marketing phrase from the subject.
- If the company or role is not stated, use an empty string — never "unknown" or "not specified".
- Job-alert emails listing many jobs are "other".
- Be conservative: if unsure, lower the confidence.
${UNTRUSTED_TEXT_RULE}`;

// How much of each email body the classifier reads. The job details are almost always near
// the top; a local model is much faster with a shorter prompt.
const MAX_BODY_CLAUDE = 6000;
const MAX_BODY_LOCAL = 2500;
const maxBody = () => (provider() === "lmstudio" ? MAX_BODY_LOCAL : MAX_BODY_CLAUDE);

export function emailPrompt(m: Pick<ParsedMessage, "from" | "subject" | "date" | "body" | "snippet">): string {
  const body = (m.body || m.snippet).replace(/\n{3,}/g, "\n\n").slice(0, maxBody());
  return `From: ${m.from}\nDate: ${m.date}\nSubject: ${m.subject}\n\n${body}`;
}

/** Validates/normalizes model output. Exported for tests. */
const PLACEHOLDER = /^(n\/?a|none|null|unknown|not (specified|mentioned|provided|stated|available)\b.*|unspecified|-+)$/i;

/** Drop placeholder text ("not specified…", "unknown") and leaked type names from a field. */
export function cleanField(v: string): string {
  const s = v.trim().replace(/^["']|["']$/g, "");
  if (!s || PLACEHOLDER.test(s) || (EMAIL_TYPES as readonly string[]).includes(s.toLowerCase())) return "";
  return s;
}

export function normalizeClassification(raw: unknown): Classification | null {
  const parsed = ClassificationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  return {
    ...c,
    company: cleanField(c.company),
    role: cleanField(c.role),
    confidence: Math.max(0, Math.min(1, c.confidence)),
  };
}

export async function classifyEmail(m: ParsedMessage): Promise<Classification | null> {
  return normalizeClassification(await json(ClassificationSchema, CLASSIFY_SYSTEM, emailPrompt(m)));
}
