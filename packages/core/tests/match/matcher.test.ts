import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-matcher-"));
});

const llm = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../../src/llm", async (orig) => ({ ...(await orig<typeof import("../../src/llm")>()), json: llm.json }));

import { pickResume } from "../../src/match/resumePick";
import { HONESTY_RULES, RESUME_CHARS, matchPosting } from "../../src/match/matcher";
import { saveResume } from "../../src/resumes";

describe("pickResume", () => {
  const resumes = [
    { id: 1, text: "Frontend React designer CSS Figma", is_default: 1 },
    { id: 2, text: "Python LLM RAG evaluation pipelines Kubernetes AWS", is_default: 0 },
  ];
  it("picks the resume sharing the most job keywords", () => {
    expect(pickResume("We need Python and LLM evaluation experience on AWS", resumes)).toBe(2);
  });
  it("falls back to the default resume when nothing overlaps", () => {
    expect(pickResume("Forklift operator", resumes)).toBe(1);
  });
  it("returns null with no resumes", () => expect(pickResume("x", [])).toBeNull());
});

describe("matchPosting", () => {
  it("scores with the job-description-analyzer skill and clamps output", async () => {
    await saveResume("ai.txt", Buffer.from("Python LLM RAG evaluation"));
    llm.json.mockResolvedValueOnce({ score: 104, reasons: ["LLM work"], gaps: [] });
    const r = await matchPosting({ company: "Acme", title: "AI Engineer", description: "Python LLM" });
    expect(r.score).toBe(100);
    expect(r.resumeId).not.toBeNull();
    const [, system, user] = llm.json.mock.calls[0];
    expect(system.startsWith(HONESTY_RULES)).toBe(true);
    expect(system).toContain("# Job Description Analyzer");
    expect(user).toContain("AI Engineer at Acme");
  });
  it("throws when the model returns nothing usable", async () => {
    llm.json.mockResolvedValueOnce(null);
    await expect(matchPosting({ company: "A", title: "B", description: "C" })).rejects.toThrow(/match/i);
  });
});

describe("resume cap (I3)", () => {
  it("caps the resume at 12000 chars for Claude and 6000 for LM Studio", async () => {
    await saveResume("long.txt", Buffer.from(`Python LLM ${"x".repeat(20_000)}`));
    const prev = process.env.AI_PROVIDER;
    try {
      for (const [prov, cap] of [["claude", 12_000], ["lmstudio", 6_000]] as const) {
        process.env.AI_PROVIDER = prov;
        llm.json.mockClear();
        llm.json.mockResolvedValueOnce({ score: 50, reasons: [], gaps: [] });
        await matchPosting({ company: "Acme", title: "LLM Engineer", description: "Python LLM xxxx" });
        const user = String(llm.json.mock.calls[0][2]);
        const resumePart = user.slice("Candidate resume:\n".length, user.indexOf("\n\n=== Job:"));
        expect(resumePart.length).toBe(cap);
        expect(RESUME_CHARS[prov]).toBe(cap);
      }
    } finally {
      if (prev === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = prev;
    }
  });
});
