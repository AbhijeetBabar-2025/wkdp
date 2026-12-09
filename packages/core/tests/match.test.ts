import { describe, expect, it } from "vitest";
import { companyKey, pickMatch, roleKey } from "../src/match";

describe("companyKey", () => {
  it("strips legal suffixes and punctuation", () => {
    expect(companyKey("Stripe, Inc.")).toBe("stripe");
    expect(companyKey("Acme Technologies LLC")).toBe("acme");
    expect(companyKey("AT&T")).toBe("at and t");
    expect(companyKey("  Palantir   Technologies ")).toBe("palantir");
  });
});

describe("roleKey", () => {
  it("normalizes seniority abbreviations", () => {
    expect(roleKey("Sr. AI Engineer")).toBe(roleKey("Senior AI Engineer"));
    expect(roleKey("ML Engineer (Remote)")).toBe("ml engineer");
  });
});

describe("pickMatch", () => {
  const apps = [
    { id: 1, company_key: "stripe", role: "Senior AI Engineer" },
    { id: 2, company_key: "stripe", role: "Staff Engineer" },
    { id: 3, company_key: "openai", role: null },
  ];
  it("matches company + role", () => {
    expect(pickMatch(apps, "Stripe Inc", "Sr AI Engineer")?.id).toBe(1);
  });
  it("is ambiguous without a role when a company has several apps", () => {
    expect(pickMatch(apps, "Stripe", "")).toBeNull();
  });
  it("uses the only application when role is missing", () => {
    expect(pickMatch(apps, "OpenAI", "")?.id).toBe(3);
    expect(pickMatch(apps, "OpenAI", "Research Engineer")?.id).toBe(3);
  });
  it("does not match a different company", () => {
    expect(pickMatch(apps, "Google", "Senior AI Engineer")).toBeNull();
  });
  it("does not merge clearly different roles", () => {
    expect(pickMatch(apps, "Stripe", "Product Designer")).toBeNull();
  });
});
