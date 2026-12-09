import { describe, expect, it, vi } from "vitest";
import { judgeProgress, judgeSubmission } from "../../src/apply/verdict";

const page = { url: "https://apply.workable.com/acme/j/1/apply", text: "Thanks! Your application for AI Engineer was received.", company: "Acme", title: "AI Engineer" };

describe("AI check after Submit", () => {
  it("returns the AI's verdict, with the page text sent as data", async () => {
    const ask = vi.fn(async () => ({ verdict: "submitted", reason: "The page says the application was received." }));
    expect(await judgeSubmission(page, ask)).toEqual({ verdict: "submitted", reason: "The page says the application was received." });
    const [, system, user] = ask.mock.calls[0] as unknown as [unknown, string, string];
    expect(system).toMatch(/only when the page clearly says/i);
    expect(user).toContain("<page_text>");
    expect(user).toContain("Your application for AI Engineer was received.");
  });
  it("reads an unusable or refused answer as unknown", async () => {
    expect(await judgeSubmission(page, async () => null)).toMatchObject({ verdict: "unknown" });
    expect(await judgeSubmission(page, async () => ({ verdict: "maybe" }))).toMatchObject({ verdict: "unknown" });
  });
  it("sends at most 4,000 characters of page text", async () => {
    const ask = vi.fn(async () => ({ verdict: "unknown", reason: "unclear" }));
    await judgeSubmission({ ...page, text: "x".repeat(10_000) }, ask);
    const user = (ask.mock.calls[0] as unknown as [unknown, string, string])[2];
    expect(user.match(/x{100,}/)![0]).toHaveLength(4000);
  });
});

describe("AI check on the agent's progress", () => {
  it("says stuck or not, from the recent steps", async () => {
    const ask = vi.fn(async () => ({ stuck: true, reason: "It keeps reopening the same dropdown." }));
    expect(await judgeProgress({ url: "https://x/apply", steps: ["click({\"ref\":\"4\"}) → Clicked [4]."] }, ask)).toEqual({ stuck: true, reason: "It keeps reopening the same dropdown." });
    expect((ask.mock.calls[0] as unknown as [unknown, string, string])[2]).toContain("click({\"ref\":\"4\"})");
  });
  it("an unusable answer never stops the run", async () => {
    expect(await judgeProgress({ url: "u", steps: [] }, async () => null)).toEqual({ stuck: false, reason: "No usable answer from the AI check." });
  });
});
