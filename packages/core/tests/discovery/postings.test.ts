import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-postings-"));
});

import { createApplication } from "../../src/applications";
import { getPref } from "../../src/engine/prefs";
import { listBoardJobs } from "../../src/ats/boards";
import { addFavorite, listFavorites, MAX_FAVORITES, removeFavorite, watchFavorites } from "../../src/discovery/favorites";
import { alreadyOnBoard, getPosting, listPostings, postingFromBoardJob, setPostingState, upsertPosting } from "../../src/discovery/postings";
import { fixturePath } from "../helpers/fixtures";

const gh = fs.readFileSync(fixturePath("boards/greenhouse.json"), "utf8");
const fetcher = async (url: string) =>
  url.includes("boards-api.greenhouse.io/v1/boards/acme") ? new Response(gh, { status: 200 }) : new Response("{}", { status: 404 });

describe("postings", () => {
  it("dedupes the same job seen from an alert and from a favorite (Review Focus #2)", async () => {
    const [job] = await listBoardJobs({ ats: "greenhouse", board: "acme" }, fetcher);
    const fromFavorite = upsertPosting(postingFromBoardJob(job, "favorite"));
    const fromAlert = upsertPosting(postingFromBoardJob(job, "alert", "linkedin:4474052235"));
    expect(fromFavorite.created).toBe(true);
    expect(fromAlert).toEqual({ id: fromFavorite.id, created: false });
    expect(listPostings().filter((p) => p.ats_job_id === "8172510")).toHaveLength(1);
  });

  it("dedupes by ATS job ID even with different apply URL forms", async () => {
    const fromFavorite = upsertPosting({
      source: "favorite",
      sourceRef: "gh-9999",
      company: "Acme",
      title: "Staff Engineer",
      location: "NYC",
      remote: true,
      url: "https://boards.greenhouse.io/acme",
      applyUrl: "https://job-boards.greenhouse.io/acme/jobs/9999",
      ats: "greenhouse",
      board: "acme",
      atsJobId: "9999",
      description: "Test role",
      postedAt: "2024-01-01T00:00:00Z",
    });
    const fromAlert = upsertPosting({
      source: "alert",
      sourceRef: "linkedin:url-variant",
      company: "Acme",
      title: "Staff Engineer",
      location: "NYC",
      remote: true,
      url: "https://boards.greenhouse.io/acme",
      applyUrl: "https://boards.greenhouse.io/acme/jobs/9999?gh_src=abc",
      ats: "greenhouse",
      board: "acme",
      atsJobId: "9999",
      description: "Test role",
      postedAt: "2024-01-01T00:00:00Z",
    });
    expect(fromFavorite.created).toBe(true);
    expect(fromAlert).toEqual({ id: fromFavorite.id, created: false });
  });

  it("dedupes board-only alert jobs by source ref", () => {
    const p = { source: "alert" as const, sourceRef: "linkedin:1", company: "Wonderful", title: "FDE", location: null, remote: false, url: null, applyUrl: null, ats: "unknown", board: null, atsJobId: null, description: null, postedAt: null, state: "skipped" as const, stateReason: "board-only" };
    const a = upsertPosting(p);
    expect(upsertPosting(p)).toEqual({ id: a.id, created: false });
    expect(getPosting(a.id)?.state).toBe("skipped");
  });

  it("skips jobs already on the board", () => {
    createApplication({ company: "Globex Inc", role: "Staff Engineer", status: "applied", source: "manual" });
    expect(alreadyOnBoard("Globex", "Staff Engineer")).toBe(true);
    const r = upsertPosting({ source: "alert", sourceRef: "linkedin:2", company: "Globex", title: "Staff Engineer", location: null, remote: false, url: null, applyUrl: "https://job-boards.greenhouse.io/globex/jobs/1", ats: "greenhouse", board: "globex", atsJobId: "1", description: "x", postedAt: null });
    expect(getPosting(r.id)).toMatchObject({ state: "skipped", state_reason: "Already on your board" });
  });

  it("updates state and match fields", () => {
    const p = upsertPosting({ source: "alert", sourceRef: "state-test", company: "Test", title: "Role", location: null, remote: false, url: null, applyUrl: null, ats: "unknown", board: null, atsJobId: null, description: null, postedAt: null });
    setPostingState(p.id, "queued", null, { match_score: 88, resume_id: 1, mode: "dry_run" });
    expect(getPosting(p.id)).toMatchObject({ state: "queued", match_score: 88, mode: "dry_run" });
  });
});

describe("favorites", () => {
  it("adds a favorite by detecting its ATS and starts the dry-run window", async () => {
    const f = await addFavorite("Acme", "https://boards.greenhouse.io/acme", fetcher);
    expect(f).toMatchObject({ ats: "greenhouse", board: "acme", enabled: 1 });
    expect(getPref("dry_run_until")).not.toBe("");
  });

  it("rejects pages with no supported board", async () => {
    const noBoard = async () => new Response("<html>careers</html>", { status: 200 });
    await expect(addFavorite("Mystery", "https://mystery.example/careers", noBoard)).rejects.toThrow(/Greenhouse, Lever, Ashby, Workable, SmartRecruiters or Recruitee/);
  });

  it(`enforces the ${MAX_FAVORITES}-company limit`, async () => {
    for (let i = listFavorites().length; i < MAX_FAVORITES; i++) await addFavorite(`Co${i}`, `https://jobs.lever.co/co${i}`, fetcher);
    await expect(addFavorite("Eleven", "https://jobs.lever.co/eleven", fetcher)).rejects.toThrow(/10/);
  });

  it("watcher pulls new postings, respects the 6h interval, records errors", async () => {
    const r1 = await watchFavorites({ force: true, fetcher });
    expect(r1.checked).toBe(MAX_FAVORITES);
    expect(r1.errors.length).toBe(MAX_FAVORITES - 1); // the lever co* boards 404 in the fake
    const r2 = await watchFavorites({ fetcher });
    expect(r2.checked).toBe(0); // all checked < 6h ago
    const later = new Date(Date.now() + 7 * 3_600_000);
    expect((await watchFavorites({ fetcher, now: later })).checked).toBe(MAX_FAVORITES);
    removeFavorite(listFavorites()[0].id);
    expect(listFavorites()).toHaveLength(MAX_FAVORITES - 1);
  });
});
