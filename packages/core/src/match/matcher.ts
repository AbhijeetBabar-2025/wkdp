import { z } from "zod";
import { json, provider } from "../llm";
import { loadSkill } from "../skills";
import { listResumes } from "../resumes";
import { pickResume } from "./resumePick";
import { UNTRUSTED_TEXT_RULE } from "../untrusted";

export const HONESTY_RULES = `RULES (highest priority):
- Never invent employers, titles, dates, degrees, metrics, certifications, or legal facts (work authorization, sponsorship, criminal history, agreements).
- Use only facts present in the candidate's resume/profile/answers. If information is missing, say so instead of guessing.
${UNTRUSTED_TEXT_RULE}`;

const MATCH_RULES = `${HONESTY_RULES}

Score how well the candidate matches this job using the framework below. Return JSON only:
- score: integer 0-100 (the framework's OVERALL MATCH SCORE). Be calibrated: 75+ only if the candidate meets nearly all REQUIRED qualifications.
- reasons: up to 5 short strings (strongest matches)
- gaps: up to 5 short strings (missing requirements)`;

const MatchSchema = z.object({ score: z.number(), reasons: z.array(z.string()), gaps: z.array(z.string()) });

/** I3: keep the prompt inside the model's context: Claude takes more than a local LM Studio model. */
export const RESUME_CHARS = { claude: 12_000, lmstudio: 6_000 } as const;

export type MatchResult = { score: number; reasons: string[]; gaps: string[]; resumeId: number | null };

export async function matchPosting(p: { company: string; title: string; description: string | null }): Promise<MatchResult> {
  const resumes = listResumes();
  const jd = p.description ?? "";
  const resumeId = pickResume(`${p.title}\n${jd}`, resumes);
  const resume = resumes.find((r) => r.id === resumeId);
  const resumeText = resume?.text ? resume.text.slice(0, RESUME_CHARS[provider()]) : "(no resume uploaded)";
  const raw = await json(
    MatchSchema,
    `${MATCH_RULES}\n\n---\n\n${loadSkill("job-description-analyzer")}`,
    `Candidate resume:\n${resumeText}\n\n=== Job: ${p.title} at ${p.company} ===\n${jd.slice(0, 6000)}`,
  );
  const parsed = MatchSchema.safeParse(raw);
  if (!parsed.success) throw new Error("The model didn't return a usable match score");
  const { score, reasons, gaps } = parsed.data;
  return { score: Math.round(Math.max(0, Math.min(100, score))), reasons: reasons.slice(0, 5), gaps: gaps.slice(0, 5), resumeId };
}
