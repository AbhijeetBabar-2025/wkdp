import { describe, expect, it, vi } from "vitest";
import { currentAccount, withAccount } from "../src/account";
import { withApplySlot } from "../src/applySlot";

describe("apply slot", () => {
  it("runs one apply at a time across accounts, in arrival order", async () => {
    const log: string[] = [];
    let release!: () => void;
    const first = withApplySlot(async () => { log.push("A start"); await new Promise<void>((r) => (release = r)); log.push("A end"); });
    const second = withApplySlot(async () => { log.push("B start"); log.push("B end"); });
    await Promise.resolve();
    expect(log).toEqual(["A start"]);
    release();
    await Promise.all([first, second]);
    expect(log).toEqual(["A start", "A end", "B start", "B end"]);
  });

  it("a queued run keeps the account scope of its caller", async () => {
    let release!: () => void;
    const first = withApplySlot(() => new Promise<void>((r) => (release = r)));
    const seen = withAccount({ id: 42, folder: "users/x" }, () => withApplySlot(async () => currentAccount().id));
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release();
    await first;
    expect(await seen).toBe(42);
  });

  it("a failing run releases the slot", async () => {
    await expect(withApplySlot(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(withApplySlot(async () => "ok")).resolves.toBe("ok");
  });
});
