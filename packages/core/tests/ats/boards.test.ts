import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { BoardNotFoundError, clearBoardCache, findJobOnBoards, listBoardJobs, titleSimilarity } from "../../src/ats/boards";
import { htmlToText } from "../../src/text";
import { fixturePath } from "../helpers/fixtures";

const fixture = (name: string) => fs.readFileSync(fixturePath("boards", `${name}.json`), "utf8");
const json = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });

/** Fake fetcher: routes by URL substring, records calls, 404 otherwise. */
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

describe("htmlToText", () => {
  it("decodes escaped HTML and strips tags", () => {
    expect(htmlToText("&lt;p&gt;Build &lt;strong&gt;LLM&lt;/strong&gt;&lt;/p&gt;&lt;li&gt;5+ years&lt;/li&gt;")).toBe("Build LLM\n- 5+ years");
  });
});

describe("listBoardJobs", () => {
  it("normalizes Greenhouse with a canonical apply URL", async () => {
    const f = fakeFetcher({ "boards-api.greenhouse.io/v1/boards/acme/jobs": fixture("greenhouse") });
    const jobs = await listBoardJobs({ ats: "greenhouse", board: "acme" }, f);
    expect(f.calls[0]).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");
    expect(jobs[0]).toMatchObject({
      ats: "greenhouse",
      board: "acme",
      jobId: "8172510",
      company: "Acme",
      title: "Senior Software Engineer, AI Platform",
      location: "Remote - US",
      remote: true,
      applyUrl: "https://job-boards.greenhouse.io/acme/jobs/8172510",
      postedAt: "2026-09-30T14:00:00.000Z",
    });
    expect(jobs[0].description).toContain("Build LLM platform services.");
  });

  it("normalizes Lever", async () => {
    const f = fakeFetcher({ "api.lever.co/v0/postings/ramp": fixture("lever") });
    const [job] = await listBoardJobs({ ats: "lever", board: "ramp" }, f);
    expect(job).toMatchObject({ ats: "lever", company: "Ramp", title: "Forward Deployed Engineer", location: "Denver, CO", remote: false });
    expect(job.applyUrl).toBe("https://jobs.lever.co/ramp/6ed76ce8-4156-4b60-b120-403538bd66cd/apply");
    expect(job.description).toContain("3+ years TypeScript");
    expect(job.postedAt).toBe(new Date(1790000000000).toISOString());
  });

  it("normalizes Ashby and drops unlisted jobs", async () => {
    const f = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    const jobs = await listBoardJobs({ ats: "ashby", board: "linear" }, f);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ ats: "ashby", company: "Linear", remote: true, title: "Staff ML Engineer" });
  });

  it("throws BoardNotFoundError on 404", async () => {
    await expect(listBoardJobs({ ats: "lever", board: "nope" }, fakeFetcher({}))).rejects.toBeInstanceOf(BoardNotFoundError);
  });

  it("handles invalid dates by setting postedAt to null", async () => {
    const leverWithBadDate = JSON.stringify([
      {
        id: "test-id",
        text: "Test Job",
        categories: { location: "Remote" },
        workplaceType: "remote",
        hostedUrl: "https://jobs.lever.co/test/test-id",
        applyUrl: "https://jobs.lever.co/test/test-id/apply",
        descriptionPlain: "Job desc",
        createdAt: "not-a-date",
      },
    ]);
    const f = fakeFetcher({ "api.lever.co/v0/postings/test": leverWithBadDate });
    const jobs = await listBoardJobs({ ats: "lever", board: "test" }, f);
    expect(jobs[0].postedAt).toBeNull();
  });
});

describe("findJobOnBoards", () => {
  it("resolves company + title to the ATS job, trying slug variants", async () => {
    const f = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    const job = await findJobOnBoards("Linear", "Staff Machine Learning Engineer", f);
    expect(job?.jobId).toBe("7458d4e9-da2e-47bd-98cb-adfda43d42b2");
  });
  it("returns null when no title is close enough", async () => {
    const f = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    expect(await findJobOnBoards("Linear", "Head of Sales", f)).toBeNull();
  });
  it("caches board lookups (including misses) per company", async () => {
    const f = fakeFetcher({});
    await findJobOnBoards("Nowhere Co", "Engineer", f);
    const n = f.calls.length;
    await findJobOnBoards("Nowhere Co", "Another Engineer", f);
    expect(f.calls.length).toBe(n);
  });
  it("rejects on transient errors and does not cache them", async () => {
    // First call: all boards return 500 (transient error)
    const errorFetcher = async () => json("{}", 500);
    await expect(findJobOnBoards("Linear", "Engineer", errorFetcher)).rejects.toThrow();

    // Second call: with a working fetcher, succeeds (proves nothing was cached)
    const workingFetcher = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    const job = await findJobOnBoards("Linear", "Staff ML Engineer", workingFetcher);
    expect(job?.jobId).toBe("7458d4e9-da2e-47bd-98cb-adfda43d42b2");
  });
});

describe("titleSimilarity", () => {
  it("treats ML / Machine Learning and Sr / Senior as equal", () => {
    expect(titleSimilarity("Sr. ML Engineer", "Senior Machine Learning Engineer")).toBe(1);
    expect(titleSimilarity("Staff Engineer", "Account Executive")).toBe(0);
  });
});
