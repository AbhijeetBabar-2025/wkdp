import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { clearBoardCache, findJobOnBoards, hydrateDescription, listBoardJobs } from "../../src/ats/boards";
import { GUIDED_ATS, canAutoApply, detectApplySite, detectFromUrl } from "../../src/ats/detect";
import { listGuides } from "../../src/apply/guides";
import { fixturePath } from "../helpers/fixtures";

const fixture = (name: string) => fs.readFileSync(fixturePath("boards", `${name}.json`), "utf8");
const json = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });

function fakeFetcher(routes: Record<string, string>) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    for (const [k, v] of Object.entries(routes)) if (url.includes(k)) return json(v);
    return json("{}", 404);
  };
  return Object.assign(f, { calls });
}

beforeEach(() => clearBoardCache());

describe("listBoardJobs: new ATSs", () => {
  it("normalizes Workable (widget API with details)", async () => {
    const f = fakeFetcher({ "apply.workable.com/api/v1/widget/accounts/huggingface": fixture("workable") });
    const jobs = await listBoardJobs({ ats: "workable", board: "huggingface" }, f);
    expect(f.calls[0]).toBe("https://apply.workable.com/api/v1/widget/accounts/huggingface?details=true");
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      ats: "workable",
      board: "huggingface",
      jobId: "81B46579FE",
      company: "Hugging Face",
      title: "Open-Source Machine Learning Engineer - EMEA Remote",
      remote: true,
      applyUrl: "https://apply.workable.com/j/81B46579FE/apply",
      postedAt: "2026-05-29T00:00:00.000Z",
    });
    expect(jobs[0].location).toContain("Paris");
    expect(jobs[0].description).not.toMatch(/<p>/);
  });

  it("normalizes SmartRecruiters without a description, and hydrates it from the detail API", async () => {
    const f = fakeFetcher({
      "postings/744000165835486": fixture("smartrecruiters-detail"),
      "api.smartrecruiters.com/v1/companies/boschgroup/postings?": fixture("smartrecruiters"),
    });
    const jobs = await listBoardJobs({ ats: "smartrecruiters", board: "boschgroup" }, f);
    expect(jobs[0]).toMatchObject({
      ats: "smartrecruiters",
      jobId: "744000165835486",
      company: "Bosch Group",
      location: "Bischofshofen, Salzburg, Austria",
      remote: false,
      applyUrl: "https://jobs.smartrecruiters.com/boschgroup/744000165835486",
      description: "",
    });
    const d = await hydrateDescription({ ats: "smartrecruiters", board: "boschgroup", ats_job_id: "744000165835486" }, f);
    expect(d).toContain("Bosch");
    expect(await hydrateDescription({ ats: "greenhouse", board: "x", ats_job_id: "1" }, f)).toBeNull();
  });

  it("reads every SmartRecruiters page, not just the first 100 jobs, and stops at 10 pages", async () => {
    const page = (offset: number, total: number) => JSON.stringify({ offset, limit: 100, totalFound: total, content: Array.from({ length: Math.min(100, total - offset) }, (_, i) => ({ id: String(offset + i), name: `Job ${offset + i}`, company: { name: "Big" }, location: {} })) });
    const calls: string[] = [];
    const big = (total: number) => async (url: string) => {
      calls.push(url);
      const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
      return json(page(offset, total));
    };
    const jobs = await listBoardJobs({ ats: "smartrecruiters", board: "big" }, big(250));
    expect(jobs.map((j) => j.jobId)).toEqual(Array.from({ length: 250 }, (_, i) => String(i)));
    expect(calls).toEqual(["https://api.smartrecruiters.com/v1/companies/big/postings?limit=100", "https://api.smartrecruiters.com/v1/companies/big/postings?limit=100&offset=100", "https://api.smartrecruiters.com/v1/companies/big/postings?limit=100&offset=200"]);
    calls.length = 0;
    expect(await listBoardJobs({ ats: "smartrecruiters", board: "big" }, big(5000))).toHaveLength(1000);
    expect(calls).toHaveLength(10);
  });

  it("normalizes Recruitee, joining description and requirements", async () => {
    const f = fakeFetcher({ "bunq.recruitee.com/api/offers/": fixture("recruitee") });
    const [job] = await listBoardJobs({ ats: "recruitee", board: "bunq" }, f);
    expect(job).toMatchObject({
      ats: "recruitee",
      jobId: "2854395",
      company: "bunq",
      title: "Product Owner - Reporting",
      applyUrl: "https://careers.bunq.com/o/product-owner-reporting/c/new",
      postedAt: "2026-12-03T13:26:40.000Z",
    });
    expect(job.description.length).toBeGreaterThan(100);
  });

  it("alert resolution also tries the new ATSs", async () => {
    const f = fakeFetcher({ "bunq.recruitee.com/api/offers/": fixture("recruitee") });
    const found = await findJobOnBoards("bunq", "Product Owner Reporting", f);
    expect(found).toMatchObject({ ats: "recruitee", jobId: "2854395" });
  });
});

describe("detectFromUrl: new ATSs", () => {
  it.each([
    ["https://apply.workable.com/huggingface/", { ats: "workable", board: "huggingface", jobId: null }],
    ["https://apply.workable.com/huggingface/j/81B46579FE/", { ats: "workable", board: "huggingface", jobId: "81B46579FE" }],
    ["https://apply.workable.com/api/v1/widget/accounts/acme", { ats: "workable", board: "acme", jobId: null }],
    ["https://jobs.smartrecruiters.com/BoschGroup/744000165835486-produktion", { ats: "smartrecruiters", board: "boschgroup", jobId: "744000165835486" }],
    ["https://careers.smartrecruiters.com/Visa", { ats: "smartrecruiters", board: "visa", jobId: null }],
    ["https://bunq.recruitee.com/o/product-owner", { ats: "recruitee", board: "bunq", jobId: null }],
  ])("%s", (url, ref) => {
    expect(detectFromUrl(url)).toEqual(ref);
  });

  it("ignores Workable /j/ links (no account) and recruitee's own www", () => {
    expect(detectFromUrl("https://apply.workable.com/j/81B46579FE/apply")).toBeNull();
    expect(detectFromUrl("https://www.recruitee.com/pricing")).toBeNull();
  });

  it("fixed adapters and sites with a guide are auto-applied; feeds and unknown sites aren't", () => {
    expect(["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "recruitee", "workday", "icims"].every(canAutoApply)).toBe(true);
    expect(["remotive", "unknown", "__proto__"].some(canAutoApply)).toBe(false);
  });

  it("GUIDED_ATS lists exactly the shipped site guides", () => {
    expect([...GUIDED_ATS].sort()).toEqual(listGuides().map((g) => g.name).sort());
  });

  it("detects Workday apply links (apply only: no board to crawl)", () => {
    expect(detectApplySite("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Remote/AI-Engineer_R123")).toBe("workday");
    expect(detectApplySite("https://wd3.myworkdaysite.com/recruiting/acme/careers/job/x")).toBe("workday");
    expect(detectApplySite("https://careers-acme.icims.com/jobs/1234/ai-engineer/job")).toBe("icims");
    expect(detectApplySite("https://evil-icims.com/jobs/1")).toBeNull();
    expect(detectApplySite("https://example.com/jobs/1")).toBeNull();
    expect(detectFromUrl("https://acme.wd5.myworkdayjobs.com/en-US/careers")).toBeNull();
  });
});
