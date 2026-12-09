import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

// Use a throwaway DB file for this suite.
beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-"));
  process.env.JOB_HUNT_DATA = dir;
});

describe("applications + review flow (real sqlite)", () => {
  it("creates, auto-updates, and respects manual status", async () => {
    const apps = await import("../src/applications");
    const { resolveReview } = await import("../src/sync");
    const { run, get } = await import("../src/db");

    const id = apps.createApplication({ company: "Stripe, Inc.", role: "AI Engineer", status: "applied", source: "auto" });
    expect(apps.getApplication(id)?.company_key).toBe("stripe");

    // A rejection email in the review queue, linked by the user → turns red.
    run(
      "INSERT INTO emails(gmail_id, thread_id, subject, snippet, received_at, classification, confidence, needs_review) VALUES('m1','t1','Update','Unfortunately…','2026-10-01T00:00:00.000Z','rejection',0.4,1)",
    );
    resolveReview("m1", id);
    expect(apps.getApplication(id)?.status).toBe("rejected");
    expect(get<{ needs_review: number }>("SELECT needs_review FROM emails WHERE gmail_id='m1'")?.needs_review).toBe(0);

    // Manual override sticks even when an offer email is linked later.
    apps.setStatus(id, "interviewing", "manual", "test");
    run(
      "INSERT INTO emails(gmail_id, thread_id, subject, received_at, classification, needs_review) VALUES('m2','t2','Offer','2026-10-02T00:00:00.000Z','offer',1)",
    );
    resolveReview("m2", id);
    expect(apps.getApplication(id)?.status).toBe("interviewing");

    apps.addNote(id, { round: "Onsite", notes: "Went well" });
    expect(apps.listNotes(id)).toHaveLength(1);
    expect(apps.listEvents(id).map((e) => e.kind)).toContain("note");
  });
});

describe("db helpers", () => {
  it("return plain objects (safe to pass to Client Components)", async () => {
    const { all, get } = await import("../src/db");
    expect(Object.getPrototypeOf(get("SELECT 1 AS x"))).toBe(Object.prototype);
    expect(Object.getPrototypeOf(all("SELECT 1 AS x")[0])).toBe(Object.prototype);
  });
});
