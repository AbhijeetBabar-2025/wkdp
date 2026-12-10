import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ account: { id: 7, folder: "users/x", email: "me@example.com", provider: "google" as string } }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/session", () => ({ scoped: vi.fn(async (fn: (c: { account: typeof h.account }) => unknown) => fn({ account: h.account })) }));
vi.mock("@offerward/core/legacy", async (orig) => ({
  ...(await orig<typeof import("@offerward/core/legacy")>()),
  claimLegacy: vi.fn(),
  declineLegacy: vi.fn(),
}));

import { claimLegacy, declineLegacy, LegacyClaimError } from "@offerward/core/legacy";
import { claimLegacyAction, declineLegacyAction } from "../app/claim-actions";

beforeEach(() => {
  vi.mocked(claimLegacy).mockReset();
  vi.mocked(declineLegacy).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.account.provider = "google";
});

describe("claimLegacyAction maps failures", () => {
  it("success goes to the board", async () => {
    await expect(claimLegacyAction()).rejects.toThrow(/^REDIRECT:\/$/);
  });
  it("an account that already has its own data gets error=has_data", async () => {
    vi.mocked(claimLegacy).mockImplementation(() => { throw new LegacyClaimError("has_data", "already has data"); });
    await expect(claimLegacyAction()).rejects.toThrow("REDIRECT:/claim?error=has_data");
  });
  it("any other failure gets the generic error=busy", async () => {
    vi.mocked(claimLegacy).mockImplementation(() => { throw new Error("disk full"); });
    await expect(claimLegacyAction()).rejects.toThrow("REDIRECT:/claim?error=busy");
  });
  it("the guest and test accounts never reach the claim or the decline", async () => {
    for (const p of ["guest", "test"]) {
      h.account.provider = p;
      await expect(claimLegacyAction()).rejects.toThrow(/^REDIRECT:\/$/);
      await expect(declineLegacyAction()).rejects.toThrow(/^REDIRECT:\/$/);
    }
    expect(claimLegacy).not.toHaveBeenCalled();
    expect(declineLegacy).not.toHaveBeenCalled();
  });
});
