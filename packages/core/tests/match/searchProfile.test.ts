import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-profile-plan-"));
});

const llm = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../../src/llm", async (orig) => ({ ...(await orig<typeof import("../../src/llm")>()), json: llm.json }));

import { applySearchProfile, buildSearchProfile, planFromProfile, type SearchProfile } from "../../src/match/searchProfile";
import { currentPlan } from "../../src/match/titleRank";
import { getPref, setPref } from "../../src/engine/prefs";
import { saveResume } from "../../src/resumes";

const profile: SearchProfile = {
  titles: [
    { title: "Machine Learning Engineer", weight: 1, variants: ["ML Engineer", "machine learning engineer", "Applied Scientist"] },
    { title: "data scientist", weight: 1.7, variants: [] },
  ],
  exclude_keywords: ["intern", "Sales"],
  arcs: [{ when: "DevOps", multiplier: -3, why: "ops role" }],
  locations: ["Berlin", "germany"],
  remote_ok: true,
};

describe("buildSearchProfile", () => {
  it("asks for an upload first when there's no resume", async () => {
    await expect(buildSearchProfile()).rejects.toThrow(/Upload a resume/);
    expect(llm.json).not.toHaveBeenCalled();
  });

  it("sends the resume as untrusted text and returns the validated profile", async () => {
    await saveResume("cv.txt", Buffer.from("ML engineer at Acme. PyTorch, ranking systems. Berlin."));
    llm.json.mockResolvedValueOnce(profile);
    expect(await buildSearchProfile()).toEqual(profile);
    const [, system, user] = llm.json.mock.calls[0];
    expect(system).toMatch(/untrusted/);
    expect(user).toContain("PyTorch");
  });

  it("rejects a malformed answer with a plain message", async () => {
    llm.json.mockResolvedValueOnce({ titles: [] });
    await expect(buildSearchProfile()).rejects.toThrow(/usable search profile/);
  });
});

describe("applying a profile", () => {
  it("normalizes into a valid plan: lowercase, deduped wordings, weights clamped to 0-1", () => {
    const plan = planFromProfile(profile);
    expect(plan.nodes[0]).toEqual({
      id: "machine learning engineer",
      weight: 1,
      forms: [
        { text: "machine learning engineer", weight: 1 },
        { text: "ml engineer", weight: 0.9 },
        { text: "applied scientist", weight: 0.9 },
      ],
    });
    expect(plan.nodes[1].weight).toBe(1);
    expect(plan.arcs).toEqual([{ when: "devops", multiplier: 0, why: "ops role" }]);
  });

  it("replaces titles and plan, merges exclusions, fills locations only when empty", () => {
    setPref("exclude_keywords", "intern, internship");
    setPref("locations", "");
    const r = applySearchProfile(profile);
    expect(r.titles).toEqual(["machine learning engineer", "ml engineer", "applied scientist", "data scientist"]);
    expect(getPref("titles")).toBe("machine learning engineer, ml engineer, applied scientist, data scientist");
    expect(getPref("exclude_keywords")).toBe("intern, internship, sales");
    expect(getPref("locations")).toBe("berlin, germany");
    expect(currentPlan().nodes.map((n) => n.id)).toEqual(["machine learning engineer", "data scientist"]);

    setPref("locations", "remote");
    applySearchProfile(profile);
    expect(getPref("locations")).toBe("remote");
  });
});
