import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, NUMERIC_BOUNDS } from "../../src/engine/prefs";

// The defaults a new install starts with are a safety promise (docs/RESPONSIBLE_USE.md). Loosening one must be a
// deliberate, reviewed change: update this test and explain why in the pull request (.github/CODEOWNERS).
describe("safe defaults", () => {
  it("keeps the pacing limits, the score bar, the AI spend limit and data retention", () => {
    expect(DEFAULT_PREFS).toMatchObject({
      daily_cap: "15",
      per_company_cap: "2",
      site_hourly_cap: "4",
      min_score: "75",
      ai_monthly_cap_usd: "20",
      run_retention_days: "90",
    });
  });

  it("starts paused on nothing risky: the agent never submits, consent is not pre-given, no feeds or crawling", () => {
    expect(DEFAULT_PREFS).toMatchObject({ agent_submit: "0", terms_accepted: "", dry_run_until: "", feeds: "", discover_companies: "0" });
  });

  it("caps how far the limits can be raised", () => {
    expect(NUMERIC_BOUNDS.daily_cap[1]).toBeLessThanOrEqual(100);
    expect(NUMERIC_BOUNDS.per_company_cap[1]).toBeLessThanOrEqual(20);
    expect(NUMERIC_BOUNDS.site_hourly_cap[1]).toBeLessThanOrEqual(20);
  });
});
