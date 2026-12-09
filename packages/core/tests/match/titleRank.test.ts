import { describe, expect, it } from "vitest";
import { planFromTitles, rankTitles, SearchPlanSchema, type SearchPlan } from "../../src/match/titleRank";

const plan: SearchPlan = {
  nodes: [
    { id: "ml engineer", weight: 1, forms: [{ text: "machine learning engineer", weight: 1 }, { text: "ml engineer", weight: 1 }, { text: "ai engineer", weight: 0.8 }] },
    { id: "seniority", weight: 0.3, forms: [{ text: "senior", weight: 1 }, { text: "staff", weight: 1 }] },
  ],
  arcs: [{ when: "devops", multiplier: 0.2, why: "Platform ops, not ML" }],
};

const byTitle = (titles: string[], p = plan) => Object.fromEntries(rankTitles(titles, p).map((r, i) => [titles[i], r]));

describe("rankTitles", () => {
  it("orders by weighted wordings, adds smaller nodes, and scores zero with no match", () => {
    const r = byTitle(["Senior ML Engineer", "ML Engineer", "Senior Accountant", "Chef"]);
    expect(r["Senior ML Engineer"].score).toBeGreaterThan(r["ML Engineer"].score);
    expect(r["ML Engineer"].score).toBeGreaterThan(r["Senior Accountant"].score);
    expect(r["Senior Accountant"].score).toBeGreaterThan(0);
    expect(r["Chef"]).toEqual({ score: 0, hits: [], arcs: [] });
  });

  it("matches whole phrases only, case- and punctuation-insensitive", () => {
    const r = byTitle(["Staff Machine-Learning Engineer", "HTML Engineer", "AI Engineering Manager"]);
    expect(r["Staff Machine-Learning Engineer"].hits.map((h) => h.form)).toEqual(["machine learning engineer", "staff"]);
    expect(r["HTML Engineer"].score).toBe(0); // "ml" inside "html" doesn't count
    expect(r["AI Engineering Manager"].score).toBe(0); // "ai engineer" isn't a whole-word match
  });

  it("counts each node once, with its best wording", () => {
    const [r] = rankTitles(["ML Engineer / Machine Learning Engineer"], plan);
    expect(r.hits.filter((h) => h.node === "ml engineer")).toHaveLength(1);
  });

  it("an arc scales the whole title and is listed in the explanation", () => {
    const r = byTitle(["ML Engineer", "ML Engineer, DevOps"]);
    expect(r["ML Engineer, DevOps"].score).toBeCloseTo(r["ML Engineer"].score * 0.2, 2);
    expect(r["ML Engineer, DevOps"].arcs).toEqual([{ when: "devops", multiplier: 0.2 }]);
  });

  it("rarer words in the batch are worth more", () => {
    const p: SearchPlan = { nodes: [{ id: "role", weight: 1, forms: [{ text: "engineer", weight: 1 }, { text: "llm", weight: 1 }] }], arcs: [] };
    const titles = ["Engineer", "Backend Engineer", "Frontend Engineer", "Data Engineer", "LLM Researcher"];
    const r = byTitle(titles, p);
    expect(r["LLM Researcher"].score).toBeGreaterThan(r["Engineer"].score);
  });

  it("an empty plan ranks every title zero", () => {
    expect(rankTitles(["Anything"], { nodes: [], arcs: [] })).toEqual([{ score: 0, hits: [], arcs: [] }]);
  });
});

describe("plans", () => {
  it("planFromTitles makes one node of weight 1 per target title", () => {
    expect(planFromTitles(["ai engineer", "forward deployed engineer"])).toEqual({
      nodes: [
        { id: "ai engineer", weight: 1, forms: [{ text: "ai engineer", weight: 1 }] },
        { id: "forward deployed engineer", weight: 1, forms: [{ text: "forward deployed engineer", weight: 1 }] },
      ],
      arcs: [],
    });
  });

  it("the schema clamps nothing silently: bad weights are rejected", () => {
    expect(SearchPlanSchema.safeParse(plan).success).toBe(true);
    expect(SearchPlanSchema.safeParse({ nodes: [{ id: "x", weight: -1, forms: [] }], arcs: [] }).success).toBe(false);
    expect(SearchPlanSchema.safeParse({ nodes: [], arcs: [{ when: "x", multiplier: 9 }] }).success).toBe(false);
  });
});
