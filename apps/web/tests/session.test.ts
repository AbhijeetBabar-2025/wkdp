import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore } from "@offerward/core/config";
import { withAccount } from "@offerward/core/account";
import { findOrCreateAccount } from "@offerward/core/accounts";
import { get } from "@offerward/core/db";
import { ensureProfile, localSignInEnabled } from "../lib/profile";

configureCore({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "jh-signin-")) });

describe("sign-in helpers", () => {
  it("ensureProfile creates the account's profile row once, then refreshes name and picture", () => {
    const a = findOrCreateAccount({ email: "p@example.com", provider: "google" });
    withAccount(a, () => ensureProfile({ email: "p@example.com", name: "Pat", picture: null }));
    withAccount(a, () => ensureProfile({ email: "p@example.com", name: "Pat Q", picture: "https://x/p.png" }));
    const rows = withAccount(a, () => get<{ n: number; name: string }>("SELECT COUNT(*) n, MAX(name) name FROM user"));
    expect(rows).toEqual({ n: 1, name: "Pat Q" });
  });

  it("local sign-in is off unless LOCAL_SIGNIN=1", () => {
    vi.stubEnv("LOCAL_SIGNIN", "");
    expect(localSignInEnabled()).toBe(false);
    vi.stubEnv("LOCAL_SIGNIN", "1");
    expect(localSignInEnabled()).toBe(true);
    vi.unstubAllEnvs();
  });
});
