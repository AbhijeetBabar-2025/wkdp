import { afterEach, describe, expect, it, vi } from "vitest";

// m7: a failed needs-you priming at start is logged (account folder, never the email), not swallowed.
vi.mock("../src/events", async (orig) => ({
  ...(await orig<typeof import("../src/events")>()),
  primeNeedsYou: () => { throw new Error("database is locked"); },
}));

import { startAccountBackground, stopAllBackground } from "../src/background";

afterEach(async () => { await stopAllBackground(); vi.restoreAllMocks(); });

describe("startAccountBackground priming", () => {
  it("logs what failed with the account folder and still starts", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = startAccountBackground({ id: 41, folder: "users/abc123" }, { inboxSync: false, engine: false }, { setTimer: () => 0, clearTimer: () => {} });
    expect(h.running).toBe(true);
    expect(err).toHaveBeenCalledTimes(1);
    const line = err.mock.calls[0].map(String).join(" ");
    expect(line).toContain("users/abc123");
    expect(line).toContain("database is locked");
  });
});
