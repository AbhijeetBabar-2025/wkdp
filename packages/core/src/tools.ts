import { write } from "./llm";
import { loadSkill } from "./skills";
import { candidateContext } from "./profile";
import { addEvent, getApplication, updateFields } from "./applications";
import { UNTRUSTED_TEXT_RULE } from "./untrusted";

// ResumeSkills-powered helpers on an application. Each needs the pasted job description.

export const TOOLS = {
  fit: { skill: "job-description-analyzer", field: "fit_analysis", label: "Fit analysis" },
  tailor: { skill: "resume-tailor", field: "tailored_resume", label: "Tailored resume" },
  cover: { skill: "cover-letter-generator", field: "cover_letter", label: "Cover letter" },
} as const;
export type ToolKey = keyof typeof TOOLS;

export const OUTPUT_RULES = `Work non-interactively: do not ask follow-up questions; make reasonable assumptions and mark anything the candidate must verify with [brackets].
Never invent experience, employers, degrees or metrics that are not in the candidate's materials.
Format the answer as clean Markdown.
${UNTRUSTED_TEXT_RULE}`;

export async function runTool(applicationId: number, key: ToolKey): Promise<void> {
  const app = getApplication(applicationId);
  if (!app) throw new Error("Application not found");
  if (!app.jd_text?.trim()) throw new Error("Paste the job description first.");
  const tool = TOOLS[key];
  const out = await write(
    `${OUTPUT_RULES}\n\n---\n\n${loadSkill(tool.skill)}`,
    `${candidateContext()}\n\n=== Job ===\nCompany: ${app.company}\nRole: ${app.role ?? "(unknown)"}\n\n${app.jd_text}`,
  );
  updateFields(applicationId, { [tool.field]: out });
  addEvent(applicationId, "ai", `${tool.label} generated`, `via ${tool.skill}`);
}
