import { describe, expect, it } from "vitest";
import { emailPrompt, normalizeClassification } from "../src/classify";
import { buildRaw } from "../src/gmail";

describe("normalizeClassification", () => {
  it("accepts a valid result and trims/clamps", () => {
    expect(normalizeClassification({ type: "rejection", company: " Stripe ", role: "", confidence: 1.4, summary: "x" })).toEqual({
      type: "rejection",
      company: "Stripe",
      role: "",
      confidence: 1,
      summary: "x",
    });
  });
  it("rejects unknown types and missing fields", () => {
    expect(normalizeClassification({ type: "spam", company: "", role: "", confidence: 0.5, summary: "" })).toBeNull();
    expect(normalizeClassification(null)).toBeNull();
    expect(normalizeClassification({ type: "offer" })).toBeNull();
  });
});

describe("emailPrompt", () => {
  it("falls back to snippet and truncates long bodies", () => {
    const p = emailPrompt({ from: "a@b.com", subject: "Hi", date: "d", body: "", snippet: "snip" });
    expect(p).toContain("snip");
    const long = emailPrompt({ from: "a", subject: "s", date: "d", body: "x".repeat(10000), snippet: "" });
    expect(long.length).toBeLessThan(6200);
  });
});

describe("buildRaw", () => {
  it("threads replies with In-Reply-To/References and encodes UTF-8 subjects", () => {
    const raw = Buffer.from(
      buildRaw({ to: "r@co.com", subject: "Re: Café chat", body: "Hello", inReplyTo: "<m1@x>", references: "<m0@x>" }),
      "base64url",
    ).toString();
    expect(raw).toContain("In-Reply-To: <m1@x>");
    expect(raw).toContain("References: <m0@x> <m1@x>");
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(raw.endsWith("\r\n\r\nHello")).toBe(true);
  });
});

describe("cleanField (small-model junk)", () => {
  it("blanks placeholders and leaked type names", async () => {
    const { cleanField } = await import("../src/classify");
    for (const junk of ["not specified in the email", "Unknown", "N/A", "recruiter_outreach", "none", "  "]) expect(cleanField(junk)).toBe("");
    expect(cleanField("Senior AI Engineer")).toBe("Senior AI Engineer");
    expect(cleanField('"Netflix"')).toBe("Netflix");
  });
});

describe("emailPrompt length per provider", () => {
  it("reads 2,500 chars for LM Studio and 6,000 for Claude", async () => {
    const m = { from: "a", subject: "s", date: "d", body: "x".repeat(10000), snippet: "" };
    const keep = { p: process.env.AI_PROVIDER };
    process.env.AI_PROVIDER = "lmstudio";
    expect(emailPrompt(m).length).toBeLessThan(2600);
    process.env.AI_PROVIDER = "claude";
    expect(emailPrompt(m).length).toBeGreaterThan(5900);
    process.env.AI_PROVIDER = keep.p;
    if (keep.p === undefined) delete process.env.AI_PROVIDER;
  });
});
