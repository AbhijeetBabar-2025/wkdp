import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-pipe-disc-"));
});

const m = vi.hoisted(() => ({ matchPosting: vi.fn(), hydrateDescription: vi.fn() }));
vi.mock("../../src/match/matcher", async (orig) => ({ ...(await orig<typeof import("../../src/match/matcher")>()), matchPosting: m.matchPosting }));
vi.mock("../../src/ats/boards", async (orig) => ({ ...(await orig<typeof import("../../src/ats/boards")>()), hydrateDescription: m.hydrateDescription }));

import { runMatching } from "../../src/engine/pipeline";
import { getPosting, upsertPosting } from "../../src/discovery/postings";
import { setPref } from "../../src/engine/prefs";
import { run } from "../../src/db";

let n = 0;
const add = (title: string, ats = "greenhouse", description: string | null = "Python") =>
  upsertPosting({ source: "feed", sourceRef: `t:${++n}`, company: `Co${n}`, title, location: "Remote", remote: true, url: null, applyUrl: `https://example.test/${n}`, ats, board: "b", atsJobId: String(n), description, postedAt: new Date().toISOString() }).id;

const reset = () => {
  run("UPDATE postings SET state = 'skipped' WHERE state IN ('new', 'matched', 'queued', 'needs_you')");
  m.matchPosting.mockReset();
  m.hydrateDescription.mockReset();
  m.matchPosting.mockResolvedValue({ score: 90, reasons: [], gaps: [], resumeId: 1 });
  m.hydrateDescription.mockResolvedValue(null);
};

describe("runMatching with discovery", () => {
  it("scores postings on sites without auto-apply but sends them to Needs you; sites with a guide are queued", async () => {
    reset();
    setPref("titles", "engineer");
    const workable = add("ML Engineer", "workable");
    const remotive = add("Data Engineer", "remotive");
    const gh = add("Platform Engineer", "greenhouse");
    const r = await runMatching();
    expect(r).toMatchObject({ needsYou: 1, queued: 2 });
    expect(getPosting(workable)).toMatchObject({ state: "queued", match_score: 90 });
    expect(getPosting(remotive)).toMatchObject({ state: "needs_you", state_reason: "Apply on the company site: no auto-apply for remotive yet" });
    expect(getPosting(gh)!.state).toBe("queued");
  });

  it("spends AI matching on the best-ranked titles first and stores the ranking", async () => {
    reset();
    setPref("titles", "");
    setPref("search_plan", JSON.stringify({ nodes: [{ id: "ml", weight: 1, forms: [{ text: "ml engineer", weight: 1 }] }, { id: "senior", weight: 0.5, forms: [{ text: "senior", weight: 1 }] }], arcs: [] }));
    const low = add("Accountant");
    const mid = add("ML Engineer");
    const top = add("Senior ML Engineer");
    await runMatching(2);
    expect(m.matchPosting.mock.calls.map((c) => c[0].title)).toEqual(["Senior ML Engineer", "ML Engineer"]);
    expect(getPosting(low)!.state).toBe("new"); // waits for a later tick
    const stored = JSON.parse(getPosting(top)!.match_json!);
    expect(stored.titleRank.hits.map((h: { form: string }) => h.form)).toEqual(["ml engineer", "senior"]);
    expect(getPosting(mid)!.state).toBe("queued");
    setPref("search_plan", "");
  });

  it("fetches a missing description before matching, and applies the keyword rule to it", async () => {
    reset();
    setPref("titles", "engineer");
    setPref("keywords", "python");
    const withPython = add("Engineer A", "smartrecruiters", null);
    const without = add("Engineer B", "smartrecruiters", null);
    m.hydrateDescription.mockImplementation(async (p: { id: number }) => (p.id === withPython ? "We use Python." : "We use Go."));
    await runMatching();
    expect(getPosting(withPython)).toMatchObject({ state: "queued", description: "We use Python." });
    expect(getPosting(without)).toMatchObject({ state: "filtered", state_reason: "None of your keywords appear" });
    expect(m.matchPosting).toHaveBeenCalledTimes(1);
    setPref("keywords", "");
  });

  it("a posting whose description can't be fetched still fails the keyword rule", async () => {
    reset();
    setPref("keywords", "python");
    const id = add("Engineer C", "workable", null);
    await runMatching();
    expect(getPosting(id)!.state).toBe("filtered");
    setPref("keywords", "");
  });
});
