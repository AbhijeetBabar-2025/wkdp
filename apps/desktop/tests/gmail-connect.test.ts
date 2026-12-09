import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { connectGmailLoopback, type ConnectDeps } from "../src/main/gmailConnect";

// Plays Google: reads the sign-in URL the app opened, then sends the browser back to the loopback address.
function harness(over: Partial<ConnectDeps> = {}) {
  let opened = "";
  const exchange = vi.fn<ConnectDeps["exchange"]>(async () => {});
  const deps: ConnectDeps = {
    authUrl: (state, lb) => `https://accounts.example.test/auth?state=${state}&redirect_uri=${encodeURIComponent(lb.redirectUri)}&code_challenge=${lb.codeChallenge}`,
    exchange,
    open: (url) => { opened = url; },
    timeoutMs: 2_000,
    ...over,
  };
  const waitOpened = async () => { while (!opened) await new Promise((r) => setTimeout(r, 5)); return new URL(opened); };
  return { deps, exchange, waitOpened };
}

describe("Gmail sign-in through the loopback address", () => {
  it("opens Google with a loopback redirect and PKCE, then exchanges the code it gets back", async () => {
    const h = harness();
    const done = connectGmailLoopback(h.deps);
    const u = await h.waitOpened();
    const redirect = new URL(u.searchParams.get("redirect_uri")!);
    expect(redirect.hostname).toBe("127.0.0.1");
    expect(redirect.pathname).toBe("/callback");
    const res = await fetch(`${redirect}?state=${u.searchParams.get("state")}&code=good-code`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Gmail is connected");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    await done;
    const [code, lb] = h.exchange.mock.calls[0];
    expect(code).toBe("good-code");
    // the challenge Google saw is the S256 hash of the verifier used in the exchange
    expect(crypto.createHash("sha256").update(lb.codeVerifier).digest("base64url")).toBe(u.searchParams.get("code_challenge"));
    expect(lb.redirectUri).toBe(redirect.toString());
    // the server is gone once it's done
    await expect(fetch(redirect)).rejects.toThrow();
  });

  it("ignores a request with the wrong state or path, and keeps waiting for the real one", async () => {
    const h = harness();
    const done = connectGmailLoopback(h.deps);
    const u = await h.waitOpened();
    const redirect = u.searchParams.get("redirect_uri")!;
    expect((await fetch(`${redirect}?state=forged&code=evil`)).status).toBe(400);
    expect((await fetch(redirect.replace("/callback", "/other"))).status).toBe(404);
    expect(h.exchange).not.toHaveBeenCalled();
    await fetch(`${redirect}?state=${u.searchParams.get("state")}&code=real`);
    await done;
    expect(h.exchange).toHaveBeenCalledOnce();
    expect(h.exchange.mock.calls[0][0]).toBe("real");
  });

  it("says so when you cancel on Google's page", async () => {
    const h = harness();
    const done = connectGmailLoopback(h.deps).then(() => null, (e: Error) => e);
    const u = await h.waitOpened();
    const res = await fetch(`${u.searchParams.get("redirect_uri")}?state=${u.searchParams.get("state")}&error=access_denied`);
    expect(await res.text()).toContain("wasn't connected");
    expect((await done)?.message).toMatch(/cancelled/);
    expect(h.exchange).not.toHaveBeenCalled();
  });

  it("reports a failed exchange on the page and to the app", async () => {
    const h = harness({ exchange: async () => { throw new Error("invalid_grant"); } });
    const done = connectGmailLoopback(h.deps).then(() => null, (e: Error) => e);
    const u = await h.waitOpened();
    const res = await fetch(`${u.searchParams.get("redirect_uri")}?state=${u.searchParams.get("state")}&code=c`);
    expect(res.status).toBe(500);
    expect((await done)?.message).toMatch(/invalid_grant/);
  });

  it("gives up after the timeout and stops listening", async () => {
    const h = harness({ timeoutMs: 150 });
    const done = connectGmailLoopback(h.deps);
    const u = await h.waitOpened();
    await expect(done).rejects.toThrow(/No answer from Google/);
    await expect(fetch(u.searchParams.get("redirect_uri")!)).rejects.toThrow();
  });
});
