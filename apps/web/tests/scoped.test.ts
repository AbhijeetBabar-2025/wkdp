import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const jar = vi.hoisted(() => ({ token: undefined as string | undefined, deleted: [] as string[] }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (n: string) => (n === "jh_session" && jar.token ? { value: jar.token } : undefined),
    delete: (n: string) => void jar.deleted.push(n),
    set: vi.fn(),
  })),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@offerward/core/lifecycle", () => ({
  signOut: vi.fn(async () => {
    throw new Error("boom token-secret-abc");
  }),
}));

import { configureCore } from "@offerward/core/config";
import { createSession, findOrCreateAccount } from "@offerward/core/accounts";
import { withAccount } from "@offerward/core/account";
import { get } from "@offerward/core/db";
import { ensureProfile } from "../lib/profile";
import { scoped, scopedApi, sessionAccount } from "../lib/session";
import { POST as logout } from "../app/api/auth/logout/route";

configureCore({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "jh-scoped-")) });

describe("scoped / scopedApi with a missing profile row", () => {
  beforeEach(() => {
    jar.token = undefined;
  });

  it("scoped() creates the profile instead of redirecting to /login", async () => {
    const a = findOrCreateAccount({ email: "np@example.com", provider: "google" });
    jar.token = createSession(a.id).token;
    const email = await scoped(({ user }) => user.email);
    expect(email).toBe("np@example.com");
    expect(withAccount(a, () => get<{ n: number }>("SELECT COUNT(*) n FROM user")?.n)).toBe(1);
  });

  it("scopedApi() creates the profile and runs the handler", async () => {
    const a = findOrCreateAccount({ email: "np2@example.com", provider: "google" });
    jar.token = createSession(a.id).token;
    const res = await scopedApi(({ user }) => new Response(user.email));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("np2@example.com");
  });

  it("scopedApi() is 401 without a session, scoped() redirects", async () => {
    expect((await scopedApi(() => new Response("x"))).status).toBe(401);
    await expect(scoped(() => 1)).rejects.toThrow("REDIRECT:/login");
  });

  it("keeps an existing profile untouched", async () => {
    const a = findOrCreateAccount({ email: "has@example.com", provider: "google" });
    withAccount(a, () => ensureProfile({ email: "has@example.com", name: "Has Name" }));
    jar.token = createSession(a.id).token;
    expect(await scoped(({ user }) => user.name)).toBe("Has Name");
    expect(sessionAccount).toBeTypeOf("function");
  });
});

describe("logout", () => {
  it("still returns 303 with Clear-Site-Data and no-store when signOut throws, without logging the token", async () => {
    jar.token = "token-secret-abc";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await logout(new Request("http://localhost/api/auth/logout", { method: "POST" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("http://localhost/login");
    expect(res.headers.get("Clear-Site-Data")).toBe('"cache", "storage"');
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(JSON.stringify(err.mock.calls)).not.toContain("token-secret-abc");
    err.mockRestore();
  });
});
