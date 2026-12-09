/**
 * End-to-end feature automation (offline): drives every feature with the dummy data in
 * tests/fixtures/dummy-data.json against a real SQLite DB. Gmail and Claude are mocked —
 * every outbound call is recorded so we can assert nothing is sent without approval.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";

const h = await vi.hoisted(async () => {
  // Set before the core is imported (the env default is read at call time, so this is belt and braces).
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-feat-"));
  process.env.JOB_HUNT_DATA = dir;
  return {
    dir,
    sent: [] as string[],
    deleted: [] as string[],
    drafts: [] as { id: string; threadId: string; raw: string }[],
    updated: [] as string[],
  };
});

vi.mock("../src/gmail", async (orig) => {
  const real = await orig<typeof import("../src/gmail")>();
  const { dummy, toParsed } = await import("./helpers/seed");
  return {
    ...real,
    // Gmail returns newest first.
    searchJobMessageIds: vi.fn(async () => [...dummy.emails].sort((a, b) => a.days_ago - b.days_ago).map((e) => e.id)),
    getMessage: vi.fn(async (id: string) => toParsed(dummy.emails.find((e) => e.id === id)!)),
    getThread: vi.fn(async (threadId: string) => dummy.emails.filter((e) => e.threadId === threadId).map(toParsed)),
    createDraft: vi.fn(async (opts: Parameters<typeof real.buildRaw>[0] & { threadId: string }) => {
      const id = `gd-${h.drafts.length + 1}`;
      h.drafts.push({ id, threadId: opts.threadId, raw: Buffer.from(real.buildRaw(opts), "base64url").toString() });
      return id;
    }),
    updateDraft: vi.fn(async (id: string) => void h.updated.push(id)),
    sendDraft: vi.fn(async (id: string) => void h.sent.push(id)),
    deleteDraft: vi.fn(async (id: string) => void h.deleted.push(id)),
  };
});

vi.mock("../src/classify", async (orig) => {
  const real = await orig<typeof import("../src/classify")>();
  const { dummy } = await import("./helpers/seed");
  return {
    ...real,
    classifyEmail: vi.fn(async (m: { id: string }) =>
      real.normalizeClassification(dummy.emails.find((e) => e.id === m.id)!.classification),
    ),
  };
});

vi.mock("../src/llm", async (orig) => {
  const real = await orig<typeof import("../src/llm")>();
  const { dummy } = await import("./helpers/seed");
  return {
    ...real,
    aiReady: async () => true,
    write: vi.fn(async (system: string) => {
      if (system.includes("drafting a REPLY")) return dummy.ai_outputs.draft_reply;
      if (system.includes("# Job Description Analyzer")) return dummy.ai_outputs.fit_analysis;
      if (system.includes("# Resume Tailor")) return dummy.ai_outputs.tailored_resume;
      if (system.includes("# Cover Letter Generator")) return dummy.ai_outputs.cover_letter;
      throw new Error("unexpected prompt");
    }),
  };
});

import { all, get, run, setSetting } from "../src/db";
import { getApplication, listApplications, listEvents, listNotes, setStatus } from "../src/applications";
import { syncNow, reviewQueue, resolveReview } from "../src/sync";
import { listDrafts, sendPendingDraft, discardDraft, saveDraftEdits } from "../src/drafts";
import { runTool } from "../src/tools";
import { candidateContext } from "../src/profile";
import { deleteResume, listResumes, setDefaultResume } from "../src/resumes";
import { displayStatus } from "../src/status";
import { write } from "../src/llm";
import { seed, dummy } from "./helpers/seed";

const byCompany = (c: string) => listApplications().find((a) => a.company.startsWith(c))!;
let apps: Record<string, number>;

beforeAll(async () => {
  ({ apps } = await seed());
  // Pretend Gmail is connected and recruiter drafts are enabled globally.
  run("INSERT INTO oauth_tokens(provider, refresh_token, account_email) VALUES('google', 'rt', 'ada.demo@example.com')");
  setSetting("auto_reply", "1");
});

describe("1. profile & resumes", () => {
  it("seeds profile and resumes with a single default", () => {
    const resumes = listResumes();
    expect(resumes).toHaveLength(2);
    expect(resumes.filter((r) => r.is_default)).toHaveLength(1);
    expect(resumes[0].filename).toBe("Ada_Lovelace_Resume_2026.txt");
    expect(fs.existsSync(resumes[0].path)).toBe(true);
    expect(resumes[0].path.startsWith(h.dir)).toBe(true); // writes stay inside the data dir
  });

  it("feeds profile + default resume into AI context", () => {
    const ctx = candidateContext();
    expect(ctx).toContain(dummy.user.profile_text);
    expect(ctx).toContain("Ada_Lovelace_Resume_2026.txt");
  });

  it("switches the default resume and deletes files", () => {
    const [def, other] = listResumes();
    setDefaultResume(other.id);
    expect(candidateContext()).toContain(other.filename);
    setDefaultResume(def.id);
    deleteResume(other.id);
    expect(fs.existsSync(other.path)).toBe(false);
    expect(listResumes()).toHaveLength(1);
  });
});

describe("2. inbox sync → board", () => {
  let first: Awaited<ReturnType<typeof syncNow>>;
  beforeAll(async () => {
    first = await syncNow();
  });

  it("classifies every new job email", () => {
    expect(first.errors).toEqual([]);
    expect(first.classified).toBe(dummy.emails.length);
  });

  it("confirmation then rejection → Stripe ends RED (rejected), matched despite 'Stripe, Inc.' / 'Sr.'", () => {
    const stripe = listApplications().filter((a) => a.company_key === "stripe");
    expect(stripe).toHaveLength(1);
    expect(stripe[0].status).toBe("rejected");
    expect(listEvents(stripe[0].id).some((e) => e.title === "Status → rejected")).toBe(true);
  });

  it("confirmation → GREEN (applied), then interview in same thread → interviewing", () => {
    const db = byCompany("Databricks");
    expect(db.status).toBe("interviewing");
    expect(db.applied_at).not.toBeNull();
  });

  it("manual status wins over an incoming offer email (logged only)", () => {
    const a = getApplication(apps.anthropic)!;
    expect(a.status).toBe("interviewing");
    expect(listEvents(a.id).some((e) => e.title.startsWith("offer:"))).toBe(true);
  });

  it("recruiter outreach creates a 'contacted' card", () => {
    expect(byCompany("Ramp").status).toBe("contacted");
  });

  it("ignores newsletters and sends low-confidence mail to review", () => {
    expect(listApplications().some((a) => a.company === "Unknown Co")).toBe(false);
    expect(reviewQueue().map((e) => e.gmail_id)).toEqual(["m-lowconf"]);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM emails WHERE classification = 'other'")?.n).toBe(1);
  });

  it("is idempotent — a second sync processes nothing new", async () => {
    const again = await syncNow();
    expect(again.classified).toBe(0);
    expect(listApplications()).toHaveLength(dummy.applications.length + 4); // + Stripe, Databricks, Ramp, Attacker
  });

  it("stale applied cards display as ghosted", () => {
    const figma = getApplication(apps.figma)!;
    expect(displayStatus(figma.status, figma.last_activity_at)).toBe("ghosted");
  });
});

describe("3. needs-a-human review queue", () => {
  it("links a reviewed email and applies its status (auto-tracked app)", () => {
    resolveReview("m-lowconf", apps.figma);
    expect(getApplication(apps.figma)!.status).toBe("interviewing");
    expect(reviewQueue()).toHaveLength(0);
  });

  it("…but never overrides a status you set manually", () => {
    run("INSERT INTO emails(gmail_id, thread_id, subject, received_at, classification, needs_review) VALUES('m-x','t-x','No','2026-10-01T00:00:00Z','rejection',1)");
    resolveReview("m-x", apps.notion);
    expect(getApplication(apps.notion)!.status).toBe("applied");
  });
});

describe("4. manual control & interview notes", () => {
  it("manual status overrides and is recorded", () => {
    const ramp = byCompany("Ramp");
    setStatus(ramp.id, "applied", "manual", "Updated by you");
    const after = getApplication(ramp.id)!;
    expect(after.status).toBe("applied");
    expect(after.status_source).toBe("manual");
  });

  it("keeps interview notes from the dummy data", () => {
    const notes = listNotes(apps.anthropic);
    expect(notes).toHaveLength(1);
    expect(notes[0].interviewer).toBe("Jordan Lee, Engineering Manager");
  });
});

describe("5. human-in-the-loop recruiter replies", () => {
  it("drafted replies for recruiter + interview emails as Gmail drafts in-thread", () => {
    const threads = h.drafts.map((d) => d.threadId).sort();
    expect(threads).toEqual(["t-databricks", "t-evil", "t-ramp"]);
    const ramp = h.drafts.find((d) => d.threadId === "t-ramp")!;
    expect(ramp.raw).toContain("In-Reply-To: <m-recruiter-ramp@mail.example>");
    expect(ramp.raw).toContain("Subject: Re: AI Platform Lead at Ramp");
    expect(listDrafts("pending")).toHaveLength(3);
  });

  it("NEVER sends during sync — even for a prompt-injection email", () => {
    expect(h.sent).toEqual([]);
  });

  it("sends only when the user approves, with their edits", async () => {
    const d = listDrafts("pending").find((x) => x.thread_id === "t-ramp")!;
    await sendPendingDraft(d.id, "Hi Casey — edited by me.");
    expect(h.updated).toContain(d.gmail_draft_id);
    expect(h.sent).toEqual([d.gmail_draft_id]);
    expect(listDrafts("sent")).toHaveLength(1);
    expect(listDrafts("sent")[0].body).toBe("Hi Casey — edited by me.");
  });

  it("discard deletes the Gmail draft; a discarded/sent draft can't be sent", async () => {
    const d = listDrafts("pending").find((x) => x.thread_id === "t-evil")!;
    await discardDraft(d.id);
    expect(h.deleted).toEqual([d.gmail_draft_id]);
    await expect(sendPendingDraft(d.id, "x")).rejects.toThrow(/not pending/);
    const sent = listDrafts("sent")[0];
    await expect(saveDraftEdits(sent.id, "x")).rejects.toThrow(/not pending/);
    expect(h.sent).toHaveLength(1);
  });

  it("per-job toggle off suppresses drafting", async () => {
    run("UPDATE applications SET auto_reply = 0");
    run("DELETE FROM emails WHERE gmail_id = 'm-recruiter-ramp'");
    run("DELETE FROM drafts WHERE source_gmail_id = 'm-recruiter-ramp'");
    const before = h.drafts.length;
    await syncNow();
    expect(h.drafts.length).toBe(before);
  });
});

describe("6. ResumeSkills tools", () => {
  it("fit / tailor / cover letter use the right skills and are saved", async () => {
    for (const t of ["fit", "tailor", "cover"] as const) await runTool(apps.notion, t);
    const n = getApplication(apps.notion)!;
    expect(n.fit_analysis).toBe(dummy.ai_outputs.fit_analysis);
    expect(n.tailored_resume).toBe(dummy.ai_outputs.tailored_resume);
    expect(n.cover_letter).toBe(dummy.ai_outputs.cover_letter);
    const systemPrompt = vi.mocked(write).mock.calls.at(-1)![0];
    expect(systemPrompt).toContain("Never invent experience");
  });

  it("refuses to run without a job description", async () => {
    await expect(runTool(apps.figma, "fit")).rejects.toThrow(/job description/);
  });
});

describe("7. cleanup", () => {
  it("cascades deletes", () => {
    const id = byCompany("Stripe").id;
    run("DELETE FROM applications WHERE id = ?", id);
    expect(all("SELECT * FROM app_events WHERE application_id = ?", id)).toHaveLength(0);
  });
});

describe("8. offline replay (used by npm run seed)", () => {
  it("processEmail produces the same board as a live sync", async () => {
    const { replayEmails } = await import("./helpers/seed");
    run("DELETE FROM emails");
    run("DELETE FROM applications WHERE company IN ('Databricks', 'Ramp')");
    await replayEmails((e) => e.threadId === "t-databricks" || e.threadId === "t-ramp");
    expect(byCompany("Databricks").status).toBe("interviewing");
    expect(byCompany("Ramp").status).toBe("contacted");
  });
});

afterAll(() => fs.rmSync(h.dir, { recursive: true, force: true }));
