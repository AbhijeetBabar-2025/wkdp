import { describe, expect, it } from "vitest";
import { tokens, usd } from "../lib/money";

describe("money and token formatting", () => {
  it("shows cents, and never makes a small cost look free", () => {
    expect(usd(0)).toBe("$0.00");
    expect(usd(0.004)).toBe("<$0.01");
    expect(usd(1.234)).toBe("$1.23");
  });
  it("shortens token counts", () => {
    expect(tokens(950)).toBe("950");
    expect(tokens(1234)).toBe("1.2k");
    expect(tokens(12_345)).toBe("12k");
    expect(tokens(4_100_000)).toBe("4.1M");
  });
});
