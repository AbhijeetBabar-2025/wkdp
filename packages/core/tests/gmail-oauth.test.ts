import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-goauth-"));
  process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "test-secret";
});

import { google } from "googleapis";
import { gmailAccount, googleAuthUrl, googleExchange } from "../src/gmail";

describe("Gmail sign-in", () => {
  it("the web flow is unchanged: the app's callback, no PKCE", () => {
    const u = new URL(googleAuthUrl("st"));
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/google/callback");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("code_challenge")).toBeNull();
  });

  it("a desktop sign-in uses its loopback address and a PKCE challenge", () => {
    const u = new URL(googleAuthUrl("st2", { redirectUri: "http://127.0.0.1:54321/callback", codeChallenge: "abc123" }));
    expect(u.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:54321/callback");
    expect(u.searchParams.get("code_challenge")).toBe("abc123");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("access_type")).toBe("offline");
  });

  it("the exchange sends the same loopback address and the verifier, then saves the tokens", async () => {
    const getToken = vi.spyOn(google.auth.OAuth2.prototype, "getToken").mockImplementation(async () => ({ tokens: { access_token: "a", refresh_token: "r", expiry_date: 1 }, res: null }) as never);
    const gmail = vi.spyOn(google, "gmail").mockReturnValue({ users: { getProfile: async () => ({ data: { emailAddress: "me@example.test" } }) } } as never);
    await googleExchange("the-code", { redirectUri: "http://127.0.0.1:54321/callback", codeVerifier: "verifier-xyz" });
    expect(getToken).toHaveBeenCalledWith({ code: "the-code", codeVerifier: "verifier-xyz", redirect_uri: "http://127.0.0.1:54321/callback" });
    expect(gmailAccount()).toBe("me@example.test");
    gmail.mockRestore();
    getToken.mockRestore();
  });
});
