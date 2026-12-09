import { all, get, run } from "./db";
import { write } from "./llm";
import { loadSkill } from "./skills";
import { candidateContext } from "./profile";
import { addEvent } from "./applications";
import { createDraft, deleteDraft, getThread, sendDraft, updateDraft, type ParsedMessage } from "./gmail";
import { UNTRUSTED_TEXT_RULE } from "./untrusted";

export type Draft = {
  id: number;
  application_id: number | null;
  thread_id: string;
  source_gmail_id: string;
  gmail_draft_id: string | null;
  to_addr: string;
  subject: string;
  body: string;
  status: "pending" | "sent" | "discarded";
  created_at: string;
  sent_at: string | null;
};

export function listDrafts(status?: Draft["status"]): (Draft & { company: string | null; role: string | null })[] {
  return all(
    `SELECT d.*, a.company, a.role FROM drafts d LEFT JOIN applications a ON a.id = d.application_id
     ${status ? "WHERE d.status = ?" : ""} ORDER BY d.created_at DESC`,
    ...(status ? [status] : []),
  );
}

export function getDraft(id: number): Draft | undefined {
  return get<Draft>("SELECT * FROM drafts WHERE id = ?", id);
}

function threadTranscript(thread: ParsedMessage[]): string {
  return thread
    .slice(-6)
    .map((m) => `--- From: ${m.from} | ${m.date}\nSubject: ${m.subject}\n\n${(m.body || m.snippet).slice(0, 4000)}`)
    .join("\n\n");
}

export const REPLY_RULES = `You are drafting a REPLY on the candidate's behalf to the latest message in this email thread.
Use the frameworks below for tone and structure, but this is a reply, not a cold email:
- Write as the candidate, first person, warm and concise (under 160 words unless scheduling details need more).
- Answer what the sender actually asked. If they ask for availability, offer 2–3 placeholder slots like "[Tue 10am–12pm MT]" for the candidate to fill in.
- Never invent facts, numbers, salary expectations or commitments that are not in the resume/profile. Use [brackets] for anything the candidate must fill in.
- Output ONLY the email body text (no subject line, no markdown headings), ending with the candidate's first name.
${UNTRUSTED_TEXT_RULE}`;

/**
 * Generate a reply with ResumeSkills and save it as a Gmail draft in the same thread.
 * Never sends — sending only happens via sendPendingDraft() from the user's click.
 */
export async function draftReply(applicationId: number | null, source: ParsedMessage): Promise<number | null> {
  if (get("SELECT 1 FROM drafts WHERE source_gmail_id = ?", source.id)) return null; // already drafted

  const thread = await getThread(source.threadId);
  // Rules first: if a small local model's context forces trimming, the skill text is cut, not the rules.
  const system = [REPLY_RULES, loadSkill("cold-email-writer"), loadSkill("interview-prep-generator")].join("\n\n---\n\n");
  const body = await write(
    system,
    `${candidateContext()}\n\n=== Email thread (oldest → newest) ===\n${threadTranscript(thread)}\n\nDraft the reply to the newest message from ${source.from}.`,
    2000,
  );

  const subject = /^re:/i.test(source.subject) ? source.subject : `Re: ${source.subject}`;
  const gmailDraftId = await createDraft({
    threadId: source.threadId,
    to: source.from,
    subject,
    body,
    inReplyTo: source.rfcMessageId,
    references: source.references,
  });
  const id = run(
    `INSERT INTO drafts(application_id, thread_id, source_gmail_id, gmail_draft_id, to_addr, subject, body)
     VALUES(?, ?, ?, ?, ?, ?, ?)`,
    applicationId,
    source.threadId,
    source.id,
    gmailDraftId,
    source.from,
    subject,
    body,
  );
  if (applicationId) addEvent(applicationId, "draft", "AI reply drafted — waiting for you", `To ${source.from}`);
  return id;
}

async function sourceHeaders(d: Draft) {
  const src = get<{ rfc_message_id: string | null }>("SELECT rfc_message_id FROM emails WHERE gmail_id = ?", d.source_gmail_id);
  return { inReplyTo: src?.rfc_message_id ?? null };
}

export async function saveDraftEdits(id: number, body: string) {
  const d = getDraft(id);
  if (!d || d.status !== "pending") throw new Error("Draft is not pending");
  if (d.gmail_draft_id) {
    await updateDraft(d.gmail_draft_id, { threadId: d.thread_id, to: d.to_addr, subject: d.subject, body, ...(await sourceHeaders(d)) });
  }
  run("UPDATE drafts SET body = ? WHERE id = ?", body, id);
}

/** Human-in-the-loop: the ONLY code path that sends email. */
export async function sendPendingDraft(id: number, body: string) {
  await saveDraftEdits(id, body);
  const d = getDraft(id)!;
  if (!d.gmail_draft_id) throw new Error("Draft has no Gmail draft id");
  await sendDraft(d.gmail_draft_id);
  run("UPDATE drafts SET status = 'sent', sent_at = ? WHERE id = ?", new Date().toISOString(), id);
  if (d.application_id) addEvent(d.application_id, "email", "Reply sent ✉️", `To ${d.to_addr}`);
}

export async function discardDraft(id: number) {
  const d = getDraft(id);
  if (!d || d.status !== "pending") return;
  if (d.gmail_draft_id) {
    try {
      await deleteDraft(d.gmail_draft_id);
    } catch {
      // already deleted in Gmail — fine
    }
  }
  run("UPDATE drafts SET status = 'discarded' WHERE id = ?", id);
}
