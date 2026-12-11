"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { scoped } from "@/lib/session";
import { run, setSetting } from "@offerward/core/db";
import { STATUSES, type Status } from "@offerward/core/status";
import {
  addNote,
  createApplication,
  deleteApplication,
  deleteNote,
  setStatus,
  updateFields,
} from "@offerward/core/applications";
import { deleteResume, importFromFolder, saveResume, setDefaultResume, extractText } from "@offerward/core/resumes";
import { syncNow, resolveReview } from "@offerward/core/sync";
import { discardDraft, saveDraftEdits, sendPendingDraft } from "@offerward/core/drafts";
import { disconnectGmail } from "@offerward/core/gmail";
import { runTool, type ToolKey } from "@offerward/core/tools";
import { safeUrl } from "@offerward/core/safe";
import { getApplication } from "@offerward/core/applications";

export type ActionResult = { ok: boolean; message: string };

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- applications ----------

export async function addApplicationAction(fd: FormData) {
  return scoped(async () => {
    const company = str(fd, "company");
    if (!company) return;
    const status = (STATUSES as readonly string[]).includes(str(fd, "status")) ? (str(fd, "status") as Status) : "applied";
    const id = createApplication({
      company,
      role: str(fd, "role") || null,
      status,
      source: "manual",
      url: safeUrl(str(fd, "url")),
      jd_text: str(fd, "jd_text") || null,
    });
    redirect(`/applications/${id}`);
  });
}

export async function setStatusAction(id: number, status: Status) {
  return scoped(async () => {
    if (!(STATUSES as readonly string[]).includes(status)) return;
    setStatus(id, status, "manual", "Updated by you");
    revalidatePath("/", "layout");
  });
}

export async function releaseManualAction(id: number) {
  return scoped(async () => {
    run("UPDATE applications SET status_source = 'auto' WHERE id = ?", id);
    revalidatePath(`/applications/${id}`);
  });
}

export async function updateApplicationAction(id: number, fd: FormData) {
  return scoped(async () => {
    updateFields(id, {
      company: str(fd, "company") || undefined,
      role: str(fd, "role") || null,
      url: safeUrl(str(fd, "url")),
      location: str(fd, "location") || null,
      jd_text: str(fd, "jd_text") || null,
    });
    revalidatePath(`/applications/${id}`);
  });
}

export async function setAppAutoReplyAction(id: number, value: "inherit" | "on" | "off") {
  return scoped(async () => {
    updateFields(id, { auto_reply: value === "inherit" ? null : value === "on" ? 1 : 0 });
    revalidatePath(`/applications/${id}`);
  });
}

export async function deleteApplicationAction(id: number) {
  return scoped(async () => {
    deleteApplication(id);
    redirect("/");
  });
}

export async function addNoteAction(id: number, fd: FormData) {
  return scoped(async () => {
    addNote(id, {
      round: str(fd, "round"),
      scheduled_at: str(fd, "scheduled_at"),
      interviewer: str(fd, "interviewer"),
      notes: str(fd, "notes"),
    });
    revalidatePath(`/applications/${id}`);
  });
}

export async function deleteNoteAction(appId: number, noteId: number) {
  return scoped(async () => {
    deleteNote(noteId);
    revalidatePath(`/applications/${appId}`);
  });
}

export async function runToolAction(id: number, tool: ToolKey): Promise<ActionResult> {
  return scoped(async () => {
    try {
      await runTool(id, tool);
      revalidatePath(`/applications/${id}`);
      return { ok: true, message: "Done" };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  });
}

// ---------- email ----------

export async function syncAction(): Promise<ActionResult> {
  return scoped(async () => {
    try {
      const r = await syncNow();
      revalidatePath("/", "layout");
      const parts = [`${r.classified} new emails`, `${r.created} new apps`, `${r.updated} updated`];
      if (r.drafts) parts.push(`${r.drafts} drafts`);
      if (r.review) parts.push(`${r.review} to review`);
      if (r.errors.length) parts.push(`${r.errors.length} errors`);
      if (r.remaining) parts.push(`${r.remaining} older emails still queued (continues automatically)`);
      return { ok: r.errors.length === 0, message: parts.join(" · ") };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  });
}

export async function resolveReviewAction(gmailId: string, fd: FormData) {
  return scoped(async () => {
    const v = str(fd, "application_id");
    if (v === "new") {
      const company = str(fd, "company");
      if (!company) return;
      const id = createApplication({ company, role: str(fd, "role") || null, status: "applied", source: "auto" });
      resolveReview(gmailId, id);
    } else {
      const appId = v && v !== "dismiss" ? Number(v) : null;
      if (appId !== null && !getApplication(appId)) return; // unknown id — ignore
      resolveReview(gmailId, appId);
    }
    revalidatePath("/", "layout");
  });
}

// ---------- drafts (human in the loop) ----------

export async function saveDraftAction(id: number, body: string): Promise<ActionResult> {
  return scoped(async () => {
    try {
      await saveDraftEdits(id, body);
      return { ok: true, message: "Saved to Gmail drafts" };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  });
}

export async function sendDraftAction(id: number, body: string): Promise<ActionResult> {
  return scoped(async () => {
    try {
      await sendPendingDraft(id, body);
      revalidatePath("/", "layout");
      return { ok: true, message: "Sent ✉️" };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  });
}

export async function discardDraftAction(id: number) {
  return scoped(async () => {
    await discardDraft(id);
    revalidatePath("/", "layout");
  });
}

// ---------- profile & resumes ----------

export async function uploadResumesAction(fd: FormData): Promise<ActionResult> {
  return scoped(async () => {
    const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    const errors: string[] = [];
    for (const f of files) {
      try {
        await saveResume(f.name, Buffer.from(await f.arrayBuffer()));
      } catch (e) {
        errors.push(errMsg(e));
      }
    }
    revalidatePath("/profile");
    return { ok: !errors.length, message: errors.length ? errors.join("; ") : `Uploaded ${files.length}` };
  });
}

export async function importResumesAction(fd: FormData): Promise<ActionResult> {
  return scoped(async () => {
    const r = await importFromFolder(fd.getAll("file").map(String));
    revalidatePath("/profile");
    return { ok: !r.errors.length, message: `Imported ${r.imported}${r.errors.length ? ` · ${r.errors.join("; ")}` : ""}` };
  });
}

export async function setDefaultResumeAction(id: number) {
  return scoped(async () => {
    setDefaultResume(id);
    revalidatePath("/profile");
  });
}

export async function deleteResumeAction(id: number) {
  return scoped(async () => {
    deleteResume(id);
    revalidatePath("/profile");
  });
}

export async function saveProfileAction(fd: FormData): Promise<ActionResult> {
  return scoped(async ({ user }) => {
    let profileText = str(fd, "profile_text");
    const pdf = fd.get("linkedin_pdf");
    try {
      if (pdf instanceof File && pdf.size > 0) {
        profileText = await extractText(pdf.name, Buffer.from(await pdf.arrayBuffer()));
      }
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
    run(
      "UPDATE user SET name = ?, headline = ?, profile_text = ? WHERE id = ?",
      str(fd, "name") || user.name,
      str(fd, "headline") || null,
      profileText || null,
      user.id,
    );
    revalidatePath("/", "layout");
    return { ok: true, message: "Profile saved" };
  });
}

// ---------- settings ----------

export async function saveSettingsAction(fd: FormData) {
  return scoped(async () => {
    const minutes = Math.min(120, Math.max(2, Number(str(fd, "poll_minutes")) || 10));
    setSetting("poll_minutes", String(minutes));
    setSetting("auto_reply", fd.get("auto_reply") ? "1" : "0");
    const t = Number(str(fd, "confidence_threshold"));
    if (t >= 0 && t <= 1) setSetting("confidence_threshold", String(t));
    revalidatePath("/settings");
  });
}

export async function disconnectGmailAction() {
  return scoped(async () => {
    disconnectGmail();
    revalidatePath("/settings");
  });
}
