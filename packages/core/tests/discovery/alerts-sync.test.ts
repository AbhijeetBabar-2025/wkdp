import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-alerts-sync-"));
});

// Mock llm before importing sync
vi.mock("../../src/llm", () => ({
  aiReady: async () => true,
  aiSetupHint: () => "AI_SETUP",
}));

// Mock gmail before importing sync
vi.mock("../../src/gmail", async () => {
  const actual = await vi.importActual<typeof import("../../src/gmail")>("../../src/gmail");
  return {
    ...actual,
    gmailAccount: () => "test@gmail.com",
    searchJobMessageIds: vi.fn(async () => ["alert-1"]),
    getMessage: vi.fn(async () => ({
      id: "alert-1",
      threadId: "thread-1",
      rfcMessageId: "rfc-1",
      references: null,
      from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
      to: "user@example.com",
      subject: "Job alert",
      date: new Date().toISOString(),
      snippet: "New jobs match...",
      body: fs.readFileSync(fixturePath("alerts/linkedin-alert.txt"), "utf8"),
    })),
  };
});

// Mock classify before importing sync
vi.mock("../../src/classify", () => ({
  classifyEmail: vi.fn(),
}));

// Mock boards before importing sync
vi.mock("../../src/ats/boards", async () => {
  const actual = await vi.importActual<typeof import("../../src/ats/boards")>("../../src/ats/boards");
  return {
    ...actual,
    findJobOnBoards: vi.fn(async (company: string) => {
      if (company === "Linear") {
        return {
          ats: "ashby",
          board: "linear",
          jobId: "linear-job-1",
          company: "Linear",
          title: "Staff ML Engineer",
          location: "San Francisco, CA",
          remote: false,
          url: "https://jobs.ashbyhq.com/linear/job/staff-ml-engineer",
          applyUrl: "https://jobs.ashbyhq.com/linear/job/staff-ml-engineer/apply",
          description: "We are hiring...",
          postedAt: new Date().toISOString(),
        };
      }
      if (company === "Gametime") {
        throw new Error("HTTP 500");
      }
      return null;
    }),
  };
});

import { syncNow } from "../../src/sync";
import { get, run } from "../../src/db";
import { classifyEmail } from "../../src/classify";
import { listPostings } from "../../src/discovery/postings";
import { fixturePath } from "../helpers/fixtures";

describe("alert routing in sync", () => {
  it("processes job alerts before classification, stores as 'other', counts failures, never calls classifyEmail", async () => {
    // Setup: insert oauth_tokens so gmailAccount() is truthy
    run(
      `INSERT INTO oauth_tokens(provider, access_token, refresh_token, expiry, scope, account_email)
       VALUES(?, ?, ?, ?, ?, ?)`,
      "google",
      "access",
      "rt",
      null,
      "scope",
      "test@gmail.com",
    );

    const result = await syncNow();

    // Assert: classified=1 (the alert email), alertJobs=3 (3 jobs in alert)
    expect(result.classified).toBe(1);
    expect(result.alertJobs).toBe(3);

    // Assert: classifyEmail never called
    expect(classifyEmail).not.toHaveBeenCalled();

    // Assert: alert email stored as 'other' with no review
    const email = get<{ classification: string; needs_review: number }>(
      "SELECT * FROM emails WHERE gmail_id = ?",
      "alert-1",
    );
    expect(email).toBeDefined();
    expect(email?.classification).toBe("other");
    expect(email?.needs_review).toBe(0);

    // Assert: no application cards created
    const apps = get<{ cnt: number }>("SELECT COUNT(*) as cnt FROM applications");
    expect(apps?.cnt).toBe(0);

    // Assert: Linear posting created with state='new' and ats='ashby' from BoardJob
    const linear = listPostings().find((p) => p.company === "Linear")!;
    expect(linear).toBeDefined();
    expect(linear.state).toBe("new");
    expect(linear.ats).toBe("ashby");
    expect(linear.apply_url).toContain("jobs.ashbyhq.com/linear/");
    expect(linear.source_ref).toBe("linkedin:4000000002");

    // Assert: TalentHop posting created with state='skipped' and reason matching /Board-only/
    const talenthop = listPostings().find((p) => p.company === "TalentHop")!;
    expect(talenthop).toBeDefined();
    expect(talenthop.state).toBe("skipped");
    expect(talenthop.state_reason).toMatch(/board-only/i);
    expect(talenthop.apply_url).toBeNull();

    // Assert: Gametime posting created with state='skipped' and reason matching /lookup failed/i
    const gametime = listPostings().find((p) => p.company === "Gametime")!;
    expect(gametime).toBeDefined();
    expect(gametime.state).toBe("skipped");
    expect(gametime.state_reason).toMatch(/lookup failed/i);

    // Assert: result.errors has one entry mentioning Gametime
    const gametimeError = result.errors.find((e) => e.includes("Gametime"));
    expect(gametimeError).toBeDefined();
    expect(gametimeError).toMatch(/alert alert-1: Gametime:/);
  });
});
