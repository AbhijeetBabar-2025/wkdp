import { describe, expect, it } from "vitest";
import fs from "node:fs";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-feeds-"));
});

import { vi } from "vitest";
import { all, run } from "../../src/db";
import { setPref } from "../../src/engine/prefs";
import { listPostings } from "../../src/discovery/postings";
import { FEEDS, enabledFeeds, feedChecks, ingestFeeds, postingFromFeedJob } from "../../src/discovery/feeds";
import { listCompanies, rememberCompany, watchCompanies } from "../../src/discovery/companies";
import { fixturePath } from "../helpers/fixtures";

const feed = (name: string) => JSON.parse(fs.readFileSync(fixturePath("feeds", `${name}.json`), "utf8")) as unknown;
const board = (name: string) => fs.readFileSync(fixturePath("boards", `${name}.json`), "utf8");

function fakeFetcher(routes: Record<string, string>) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    for (const [k, v] of Object.entries(routes)) if (url.includes(k)) return new Response(v, { status: 200 });
    return new Response("{}", { status: 404 });
  };
  return Object.assign(f, { calls });
}

describe("feed parsers", () => {
  it.each([
    ["remotive", "US Remote Patient Care Advocate (Customer Service)", "VXI Global Solutions"],
    ["arbeitnow", "Experte Kreditrisikobetreuung / Credit Workout (w/m/d)", "Right Search"],
    ["himalayas", "Analista de Atendimento ao Cliente", "GARCIA DE OLIVEIRA ADVOGADOS ASSOCIADOS"],
    ["remoteok", "Senior Security Engineer AI and Cloud", "SimSpace Corporation"],
  ] as const)("%s", (name, title, company) => {
    const jobs = FEEDS[name].parse(feed(name));
    expect(jobs).toHaveLength(2); // remoteok's legal notice is not a job
    expect(jobs[0]).toMatchObject({ title, company });
    expect(jobs[0].id).not.toBe("");
    expect(jobs[0].url).toMatch(/^https:\/\//);
    expect(jobs[0].postedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const p = postingFromFeedJob(name, jobs[0]);
    expect(p).toMatchObject({ source: "feed", ats: name, board: null, applyUrl: jobs[0].url });
    expect(p.description).not.toMatch(/<p/);
  });

  it("a feed job linking to a company ATS becomes that ATS's posting", () => {
    const p = postingFromFeedJob("remotive", { id: "1", title: "Engineer", company: "Acme", location: "", remote: true, url: "https://job-boards.greenhouse.io/acme/jobs/42", html: "", postedAt: null });
    expect(p).toMatchObject({ ats: "greenhouse", board: "acme", atsJobId: "42" });
  });

  it("a feed job linking to Workday becomes a workday posting with no board", () => {
    const p = postingFromFeedJob("remotive", { id: "2", title: "Engineer", company: "Acme", location: "", remote: true, url: "https://acme.wd5.myworkdayjobs.com/careers/job/R1", html: "", postedAt: null });
    expect(p).toMatchObject({ ats: "workday", board: null, atsJobId: null });
  });

  it("garbage data parses to no jobs instead of throwing", () => {
    for (const f of Object.values(FEEDS)) {
      expect(f.parse(null)).toEqual([]);
      expect(f.parse({ jobs: "nope", data: 3 })).toEqual([]);
    }
  });
});

describe("ingestFeeds", () => {
  const routes = { "remotive.com/api": JSON.stringify(feed("remotive")), "remoteok.com/api": JSON.stringify(feed("remoteok")) };

  it("does nothing until a feed is turned on", async () => {
    const f = fakeFetcher(routes);
    expect(enabledFeeds()).toEqual([]);
    expect(await ingestFeeds({ fetcher: f })).toMatchObject({ checked: 0, added: 0 });
    expect(f.calls).toEqual([]);
  });

  it("ingests enabled feeds, ignores unknown names, and waits 6 h between fetches", async () => {
    setPref("feeds", "remotive, remoteok, monster");
    const f = fakeFetcher(routes);
    const now = new Date("2026-12-07T12:00:00Z");
    expect(await ingestFeeds({ fetcher: f, now })).toMatchObject({ checked: 2, added: 4, errors: [] });
    expect(listPostings().filter((p) => p.source === "feed")).toHaveLength(4);
    expect(await ingestFeeds({ fetcher: f, now: new Date("2026-12-07T15:00:00Z") })).toMatchObject({ checked: 0 });
    expect(await ingestFeeds({ fetcher: f, now: new Date("2026-12-07T18:00:00Z") })).toMatchObject({ checked: 2, added: 0 }); // deduped
    expect(f.calls).toHaveLength(4);
    expect(feedChecks().map((c) => [c.name, c.last_error])).toEqual([["remoteok", null], ["remotive", null]]);
  });

  it("records a failing feed without stopping the others", async () => {
    setPref("feeds", "arbeitnow, remotive");
    const f = fakeFetcher(routes); // arbeitnow → 404
    const r = await ingestFeeds({ fetcher: f, force: true });
    expect(r.errors).toEqual(["Arbeitnow (Europe, mostly Germany): HTTP 404 from Arbeitnow (Europe, mostly Germany)"]);
    expect(feedChecks().find((c) => c.name === "arbeitnow")!.last_error).toMatch(/404/);
    expect(r.checked).toBe(2);
  });

  it("adds ATS boards found in a feed posting to the company crawl list", async () => {
    const data = feed("remotive") as { jobs: { description: string }[] };
    data.jobs[0].description = `<p>Apply at <a href="https://apply.workable.com/huggingface/">our careers page</a></p>`;
    setPref("feeds", "remotive");
    const r = await ingestFeeds({ fetcher: fakeFetcher({ "remotive.com/api": JSON.stringify(data) }), force: true });
    expect(r.companies).toBe(1);
    expect(listCompanies()).toEqual([expect.objectContaining({ ats: "workable", board: "huggingface", origin: "feed" })]);
  });
});

describe("company crawl list", () => {
  it("skips boards that are already favorites, and duplicates", () => {
    run("INSERT INTO favorites(company, careers_url, ats, board) VALUES('Acme', 'https://x', 'greenhouse', 'acme')");
    expect(rememberCompany({ ats: "greenhouse", board: "acme" }, "Acme", "alert")).toBe(false);
    expect(rememberCompany({ ats: "recruitee", board: "bunq" }, "bunq", "alert")).toBe(true);
    expect(rememberCompany({ ats: "recruitee", board: "bunq" }, "bunq", "feed")).toBe(false);
  });

  it("crawls only when turned on, then every 12 h", async () => {
    const f = fakeFetcher({ "bunq.recruitee.com/api/offers/": board("recruitee"), "apply.workable.com/api/v1/widget/accounts/huggingface": board("workable") });
    expect(await watchCompanies({ fetcher: f })).toMatchObject({ checked: 0 });
    setPref("discover_companies", "1");
    const now = new Date("2026-12-07T12:00:00Z");
    const r = await watchCompanies({ fetcher: f, now });
    expect(r).toMatchObject({ checked: 2, added: 4, errors: [] });
    expect(listPostings().filter((p) => p.source === "company").map((p) => p.ats).sort()).toEqual(["recruitee", "recruitee", "workable", "workable"]);
    expect(await watchCompanies({ fetcher: f, now: new Date("2026-12-07T20:00:00Z") })).toMatchObject({ checked: 0 });
    expect(await watchCompanies({ fetcher: f, now: new Date("2026-12-08T01:00:00Z") })).toMatchObject({ checked: 2, added: 0 });
  });

  it("records a board's error and keeps going", async () => {
    rememberCompany({ ats: "smartrecruiters", board: "gone" }, "Gone Inc", "alert");
    const r = await watchCompanies({ fetcher: fakeFetcher({}), force: true, max: 50 });
    expect(r.errors.some((e) => e.startsWith("Gone Inc:"))).toBe(true);
    expect(all<{ last_error: string | null }>("SELECT last_error FROM companies WHERE board = 'gone'")[0].last_error).toBeTruthy();
  });
});
