import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-alerts-"));
});

import { ingestAlert, isJobAlert, parseLinkedInAlert } from "../../src/discovery/alerts";
import { listPostings } from "../../src/discovery/postings";
import { clearBoardCache } from "../../src/ats/boards";
import { fixturePath } from "../helpers/fixtures";

const alert = fs.readFileSync(fixturePath("alerts/linkedin-alert.txt"), "utf8");
const recs = fs.readFileSync(fixturePath("alerts/linkedin-recommendations.txt"), "utf8");

describe("isJobAlert", () => {
  it("recognizes LinkedIn job alert senders only", () => {
    expect(isJobAlert("LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>")).toBe(true);
    expect(isJobAlert("LinkedIn <jobs-noreply@linkedin.com>")).toBe(true);
    expect(isJobAlert("LinkedIn <inmail-hit-reply@linkedin.com>")).toBe(false); // recruiter InMail
    expect(isJobAlert("LinkedIn News <editors-noreply@linkedin.com>")).toBe(false);
  });
});

describe("parseLinkedInAlert", () => {
  it("extracts title / company / location / job id", () => {
    expect(parseLinkedInAlert(alert)).toEqual([
      { title: "Senior Software Engineer, AI Platform (Remote)", company: "TalentHop", location: "United States", link: "https://www.linkedin.com/comm/jobs/view/4000000001/", sourceRef: "linkedin:4000000001" },
      { title: "Staff ML Engineer", company: "Linear", location: "San Francisco, CA", link: "https://www.linkedin.com/comm/jobs/view/4000000002/", sourceRef: "linkedin:4000000002" },
      { title: "Fullstack Engineer (Senior and Staff)", company: "Gametime", location: "San Francisco, CA", link: "https://www.linkedin.com/comm/jobs/view/4000000003/", sourceRef: "linkedin:4000000003" },
    ]);
  });
  it("ignores search links in recommendation emails", () => {
    expect(parseLinkedInAlert(recs).map((j) => j.company)).toEqual(["Calendly"]);
  });
  it("returns [] for unrelated text", () => {
    expect(parseLinkedInAlert("Here are jobs you may be interested in...")).toEqual([]);
  });
});

describe("ingestAlert", () => {
  it("creates ATS postings when resolvable and board-only skips otherwise — never fetching linkedin.com", async () => {
    clearBoardCache();
    const ashby = fs.readFileSync(fixturePath("boards/ashby.json"), "utf8");
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return url.includes("api.ashbyhq.com/posting-api/job-board/linear") ? new Response(ashby) : new Response("{}", { status: 404 });
    };
    const r = await ingestAlert({ from: "jobalerts-noreply@linkedin.com", body: alert }, fetcher);
    expect(r).toEqual({ jobs: 3, resolved: 1, failed: 0, failures: [] });
    expect(calls.some((u) => u.includes("linkedin.com"))).toBe(false);
    const linear = listPostings().find((p) => p.company === "Linear")!;
    expect(linear).toMatchObject({ source: "alert", ats: "ashby", state: "new", source_ref: "linkedin:4000000002" });
    expect(linear.apply_url).toContain("jobs.ashbyhq.com/linear/");
    const talenthop = listPostings().find((p) => p.company === "TalentHop")!;
    expect(talenthop).toMatchObject({ ats: "unknown", state: "skipped", apply_url: null });
    expect(talenthop.state_reason).toMatch(/board-only/i);
  });
});
