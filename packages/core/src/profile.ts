import { get } from "./db";

export type User = {
  id: number;
  linkedin_sub: string | null;
  name: string;
  email: string | null;
  picture: string | null;
  headline: string | null;
  profile_text: string | null;
};

/** The candidate context fed to every AI prompt: profile + default resume. */
export function candidateContext(): string {
  const user = get<User>("SELECT * FROM user LIMIT 1");
  const resume = get<{ filename: string; text: string }>(
    "SELECT filename, text FROM resumes ORDER BY is_default DESC, created_at DESC LIMIT 1",
  );
  const parts: string[] = [];
  if (user) parts.push(`Candidate: ${user.name}${user.email ? ` <${user.email}>` : ""}${user.headline ? `\nHeadline: ${user.headline}` : ""}`);
  if (user?.profile_text) parts.push(`LinkedIn profile:\n${user.profile_text}`);
  if (resume) parts.push(`Resume (${resume.filename}):\n${resume.text}`);
  if (!parts.length) throw new Error("Add a resume on the Profile page first — the AI needs it for context.");
  return parts.join("\n\n");
}
