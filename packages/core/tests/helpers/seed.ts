import data from "../fixtures/dummy-data.json";
import { run } from "../../src/db";
import { addNote, createApplication } from "../../src/applications";
import { saveResume } from "../../src/resumes";

export const dummy = data;
export type DummyEmail = (typeof data.emails)[number];

export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** Load the dummy profile, resumes and applications into the current DB. */
export async function seed(): Promise<{ userId: number; apps: Record<string, number> }> {
  const u = data.user;
  const userId = run(
    "INSERT INTO user(name, email, headline, profile_text) VALUES(?, ?, ?, ?)",
    u.name,
    u.email,
    u.headline,
    u.profile_text,
  );
  for (const r of data.resumes) {
    const id = await saveResume(r.filename, Buffer.from(r.text));
    if (r.is_default) run("UPDATE resumes SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END", id);
  }
  const apps: Record<string, number> = {};
  for (const a of data.applications) {
    const id = createApplication({
      company: a.company,
      role: a.role,
      status: a.status as "applied",
      source: a.source as "auto" | "manual",
      url: a.url ?? null,
      jd_text: a.jd_text ?? null,
      at: daysAgo(a.days_ago),
    });
    for (const n of a.notes ?? []) addNote(id, n);
    apps[a.key] = id;
  }
  return { userId, apps };
}

/** Turn a dummy email into the shape lib/gmail returns. */
export function toParsed(e: DummyEmail) {
  return {
    id: e.id,
    threadId: e.threadId,
    rfcMessageId: `<${e.id}@mail.example>`,
    references: null,
    from: e.from,
    to: data.user.email,
    subject: e.subject,
    date: daysAgo(e.days_ago),
    snippet: e.body.slice(0, 80),
    body: e.body,
  };
}

/** Feed dummy emails through the real board logic (oldest first) — no Gmail, no Claude. */
export async function replayEmails(filter: (e: DummyEmail) => boolean = () => true) {
  const { processEmail } = await import("../../src/sync");
  const { normalizeClassification } = await import("../../src/classify");
  const emails = data.emails.filter(filter).sort((a, b) => b.days_ago - a.days_ago);
  for (const e of emails) processEmail(toParsed(e), normalizeClassification(e.classification), 0.6);
}
