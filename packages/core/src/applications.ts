import { all, get, run } from "./db";
import { companyKey } from "./match";
import type { Status } from "./status";

export type Application = {
  id: number;
  company: string;
  company_key: string;
  role: string | null;
  status: Status;
  status_source: "auto" | "manual";
  location: string | null;
  url: string | null;
  jd_text: string | null;
  fit_analysis: string | null;
  tailored_resume: string | null;
  cover_letter: string | null;
  auto_reply: number | null;
  applied_at: string | null;
  last_activity_at: string;
  created_at: string;
};

export type AppEvent = { id: number; application_id: number; kind: string; title: string; detail: string | null; created_at: string };
export type InterviewNote = { id: number; application_id: number; round: string | null; scheduled_at: string | null; interviewer: string | null; notes: string | null; created_at: string };

export function listApplications(): Application[] {
  return all<Application>("SELECT * FROM applications ORDER BY last_activity_at DESC");
}

export function getApplication(id: number): Application | undefined {
  return get<Application>("SELECT * FROM applications WHERE id = ?", id);
}

export function createApplication(input: {
  company: string;
  role?: string | null;
  status: Status;
  source: "auto" | "manual";
  url?: string | null;
  location?: string | null;
  jd_text?: string | null;
  at?: string;
}): number {
  const at = input.at ?? new Date().toISOString();
  const id = run(
    `INSERT INTO applications(company, company_key, role, status, status_source, url, location, jd_text, applied_at, last_activity_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.company,
    companyKey(input.company),
    input.role || null,
    input.status,
    input.source,
    input.url ?? null,
    input.location ?? null,
    input.jd_text ?? null,
    input.status === "contacted" ? null : at,
    at,
  );
  addEvent(id, "status", `Created as ${input.status}`, input.source === "manual" ? "Added manually" : "Detected from email", at);
  return id;
}

export function addEvent(applicationId: number, kind: string, title: string, detail?: string | null, at?: string) {
  run(
    "INSERT INTO app_events(application_id, kind, title, detail, created_at) VALUES(?, ?, ?, ?, ?)",
    applicationId,
    kind,
    title,
    detail ?? null,
    at ?? new Date().toISOString(),
  );
}

export function touch(applicationId: number, at?: string) {
  const ts = at ?? new Date().toISOString();
  run("UPDATE applications SET last_activity_at = MAX(last_activity_at, ?) WHERE id = ?", ts, applicationId);
}

export function setStatus(applicationId: number, status: Status, source: "auto" | "manual", reason: string, at?: string) {
  run(
    `UPDATE applications SET status = ?, status_source = ?,
       applied_at = COALESCE(applied_at, CASE WHEN ? != 'contacted' THEN ? END)
     WHERE id = ?`,
    status,
    source,
    status,
    at ?? new Date().toISOString(),
    applicationId,
  );
  addEvent(applicationId, "status", `Status → ${status}`, reason, at);
  touch(applicationId, at);
}

export function updateFields(id: number, fields: Partial<Pick<Application, "company" | "role" | "url" | "location" | "jd_text" | "fit_analysis" | "tailored_resume" | "cover_letter" | "auto_reply">>) {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (!entries.length) return;
  const sets = entries.map(([k]) => `${k} = ?`);
  const values = entries.map(([, v]) => (v as string | number | null) ?? null);
  if (fields.company) {
    sets.push("company_key = ?");
    values.push(companyKey(fields.company));
  }
  run(`UPDATE applications SET ${sets.join(", ")} WHERE id = ?`, ...values, id);
}

export function deleteApplication(id: number) {
  run("DELETE FROM applications WHERE id = ?", id);
}

export function listEvents(applicationId: number): AppEvent[] {
  return all<AppEvent>("SELECT * FROM app_events WHERE application_id = ? ORDER BY created_at DESC, id DESC", applicationId);
}

export function listNotes(applicationId: number): InterviewNote[] {
  return all<InterviewNote>("SELECT * FROM interview_notes WHERE application_id = ? ORDER BY COALESCE(scheduled_at, created_at) DESC", applicationId);
}

export function addNote(applicationId: number, n: { round?: string; scheduled_at?: string; interviewer?: string; notes?: string }) {
  run(
    "INSERT INTO interview_notes(application_id, round, scheduled_at, interviewer, notes) VALUES(?, ?, ?, ?, ?)",
    applicationId,
    n.round || null,
    n.scheduled_at || null,
    n.interviewer || null,
    n.notes || null,
  );
  addEvent(applicationId, "note", `Interview note${n.round ? `: ${n.round}` : ""}`, n.notes?.slice(0, 200));
  touch(applicationId);
}

export function deleteNote(noteId: number) {
  run("DELETE FROM interview_notes WHERE id = ?", noteId);
}
