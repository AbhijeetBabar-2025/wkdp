import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { listBoardJobs } from "../../src/ats/boards";
import { stillOpen } from "../../src/apply/liveness";
import { fixturePath } from "../helpers/fixtures";

const body = fs.readFileSync(fixturePath("boards", "workable.json"), "utf8");
const ok = async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } });

describe("stillOpen", () => {
  it("is open while the job is still on its board", async () => {
    const [job] = await listBoardJobs({ ats: "workable", board: "huggingface" }, ok);
    expect(await stillOpen({ ats: "workable", board: "huggingface", ats_job_id: job.jobId }, ok)).toBe("open");
  });

  it("is closed once the board no longer lists it", async () => {
    expect(await stillOpen({ ats: "workable", board: "huggingface", ats_job_id: "gone-123" }, ok)).toBe("closed");
  });

  it("asks SmartRecruiters about the one job, so big boards never look closed", async () => {
    const calls: string[] = [];
    const sr = (status: number) => async (url: string) => {
      calls.push(url);
      return new Response(status === 200 ? '{"id":"744"}' : "{}", { status });
    };
    expect(await stillOpen({ ats: "smartrecruiters", board: "devoteam", ats_job_id: "744" }, sr(200))).toBe("open");
    expect(await stillOpen({ ats: "smartrecruiters", board: "devoteam", ats_job_id: "744" }, sr(404))).toBe("closed");
    expect(await stillOpen({ ats: "smartrecruiters", board: "devoteam", ats_job_id: "744" }, sr(500))).toBe("unknown");
    expect(calls[0]).toBe("https://api.smartrecruiters.com/v1/companies/devoteam/postings/744");
  });

  it("is unknown when it can't tell: no board, an apply-only site, or a network error", async () => {
    const boom = async (): Promise<Response> => {
      throw new Error("offline");
    };
    expect(await stillOpen({ ats: "workable", board: null, ats_job_id: "1" }, ok)).toBe("unknown");
    expect(await stillOpen({ ats: "workday", board: "acme", ats_job_id: "1" }, ok)).toBe("unknown");
    expect(await stillOpen({ ats: "workable", board: "huggingface", ats_job_id: "1" }, boom)).toBe("unknown");
    expect(await stillOpen({ ats: "workable", board: "huggingface", ats_job_id: "1" }, async () => new Response("{}", { status: 500 }))).toBe("unknown");
  });
});
