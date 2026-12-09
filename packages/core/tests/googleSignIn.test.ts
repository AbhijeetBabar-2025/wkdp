import { describe, expect, it } from "vitest";
import { googleSignInExchange } from "../src/googleSignIn";

describe("google sign-in", () => {
  it("returns the identity only for a verified email", async () => {
    const ok = await googleSignInExchange("code", async () => ({ sub: "g1", email: "Pat@Example.com", email_verified: true, name: "Pat", picture: "p" }));
    expect(ok).toEqual({ sub: "g1", email: "Pat@Example.com", name: "Pat", picture: "p" });
  });

  it("refuses an unverified or missing email", async () => {
    await expect(googleSignInExchange("code", async () => ({ sub: "g2", email: "x@example.com", email_verified: false }))).rejects.toThrow("No verified email");
    await expect(googleSignInExchange("code", async () => ({ sub: "g3" }))).rejects.toThrow("No verified email");
    await expect(googleSignInExchange("code", async () => undefined)).rejects.toThrow("No verified email");
  });
});
