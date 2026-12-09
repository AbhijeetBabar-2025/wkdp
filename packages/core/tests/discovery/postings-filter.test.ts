import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-postings-filter-"));
});

import { countPostings, listPostings, upsertPosting, type PostingState } from "../../src/discovery/postings";

const add = (title: string, state: PostingState) =>
  upsertPosting({
    source: "favorite", sourceRef: title, company: "Acme", title, location: null, remote: false, url: `https://example.com/${title}`,
    applyUrl: null, ats: "greenhouse", board: "acme", atsJobId: title, description: null, postedAt: null, state,
  });

describe("postings filters", () => {
  add("a", "needs_you");
  add("b", "check_manually");
  add("c", "applied");
  add("d", "queued");
  add("e", "skipped");

  it("lists postings in any of several states", () => {
    expect(listPostings(["needs_you", "check_manually"]).map((p) => p.title).sort()).toEqual(["a", "b"]);
  });
  it("still lists a single state, or everything", () => {
    expect(listPostings("queued").map((p) => p.title)).toEqual(["d"]);
    expect(listPostings()).toHaveLength(5);
  });
  it("counts postings in a set of states, or all of them", () => {
    expect(countPostings(["needs_you", "check_manually"])).toBe(2);
    expect(countPostings(["applied"])).toBe(1);
    expect(countPostings()).toBe(5);
  });
});
