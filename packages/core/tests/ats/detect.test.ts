import { describe, expect, it, vi, afterEach } from "vitest";
import { boardCandidates, detectAts, detectFromHtml, detectFromUrl } from "../../src/ats/detect";
import { isPublicHttpUrl, createSafeFetch } from "../../src/net";

describe("detectFromUrl", () => {
  it.each([
    ["https://boards.greenhouse.io/stripe", { ats: "greenhouse", board: "stripe", jobId: null }],
    ["https://job-boards.greenhouse.io/anthropic/jobs/4461450008", { ats: "greenhouse", board: "anthropic", jobId: "4461450008" }],
    ["https://boards.greenhouse.io/embed/job_board?for=acme", { ats: "greenhouse", board: "acme", jobId: null }],
    ["https://boards-api.greenhouse.io/v1/boards/figma/jobs", { ats: "greenhouse", board: "figma", jobId: null }],
    ["https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply", { ats: "lever", board: "palantir", jobId: "6ed76ce8-4156-4b60-b120-403538bd66cd" }],
    ["https://jobs.ashbyhq.com/ashby", { ats: "ashby", board: "ashby", jobId: null }],
    ["https://jobs.ashbyhq.com/ashby/7458d4e9-da2e-47bd-98cb-adfda43d42b2/application", { ats: "ashby", board: "ashby", jobId: "7458d4e9-da2e-47bd-98cb-adfda43d42b2" }],
  ])("%s", (url, expected) => {
    expect(detectFromUrl(url)).toEqual(expected);
  });
  it("returns null for non-ATS URLs", () => {
    expect(detectFromUrl("https://stripe.com/jobs")).toBeNull();
    expect(detectFromUrl("https://www.linkedin.com/jobs/view/123")).toBeNull();
  });
  it("handles invalid percent-encoding in board names", () => {
    expect(detectFromUrl("https://jobs.ashbyhq.com/a%zz")).toEqual({ ats: "ashby", board: "a%zz", jobId: null });
  });
});

describe("detectFromHtml", () => {
  it("finds an embedded board in a careers page", () => {
    const html = `<html><script src="https://boards.greenhouse.io/embed/job_board/js?for=notion"></script></html>`;
    expect(detectFromHtml(html)).toEqual({ ats: "greenhouse", board: "notion", jobId: null });
    expect(detectFromHtml(`<a href="https://jobs.lever.co/ramp">Jobs</a>`)).toEqual({ ats: "lever", board: "ramp", jobId: null });
    expect(detectFromHtml("<p>no board here</p>")).toBeNull();
  });
});

describe("detectAts", () => {
  it("fetches the careers page when the URL itself isn't an ATS", async () => {
    const fake = async () => new Response(`<iframe src="https://jobs.ashbyhq.com/linear"></iframe>`, { status: 200 });
    expect(await detectAts("https://linear.app/careers", fake)).toEqual({ ats: "ashby", board: "linear", jobId: null });
  });
});

describe("boardCandidates", () => {
  it("produces slug variants", () => {
    expect(boardCandidates("Scale AI, Inc.")).toEqual(["scaleai", "scale-ai", "scale"]);
    expect(boardCandidates("Notion")).toEqual(["notion"]);
  });
});

describe("isPublicHttpUrl", () => {
  it.each([
    "http://127.0.0.1:3000",
    "http://localhost/x",
    "http://10.0.0.82:1234",
    "http://192.168.1.5",
    "http://172.20.0.1",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::]/",
    "http://[::ffff:a9fe:a9fe]/",
    "http://[fec0::1]/",
    "http://[fd00::1]/",
    "http://[::127.0.0.1]/",
    "http://[::10.0.0.1]/",
    "http://[::a9fe:a9fe]/",
    "file:///etc/passwd",
    "ftp://example.com",
    "https://user:pass@example.com",
  ])("blocks %s", (url) => {
    expect(isPublicHttpUrl(url)).toBe(false);
  });
  it.each(["https://fdic.gov/careers", "https://fedex.com/jobs"])("allows %s", (url) => {
    expect(isPublicHttpUrl(url)).toBe(true);
  });
  it("allows public https", () => {
    expect(isPublicHttpUrl("https://boards-api.greenhouse.io/v1/boards/x/jobs")).toBe(true);
  });
});

describe("createSafeFetch with DNS resolution", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects when hostname resolves to a private IP", async () => {
    const fakeResolve = async (host: string) => {
      if (host === "example.com") return ["127.0.0.1"];
      return ["93.184.216.34"];
    };
    const fakeFetch = vi.fn();
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    await expect(fetch_("https://example.com/careers")).rejects.toThrow(/not allowed/);
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("rejects if redirect location resolves to private IP", async () => {
    const fakeResolve = async (host: string) => {
      if (host === "public.com") return ["93.184.216.34"];
      if (host === "metadata.com") return ["169.254.169.254"];
      return ["93.184.216.34"];
    };
    const fakeFetch = vi.fn(async (url: string) => {
      if (url === "https://public.com/") {
        return new Response("ok", {
          status: 302,
          headers: { location: "http://metadata.com/latest" },
        });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    await expect(fetch_("https://public.com/")).rejects.toThrow(/not allowed/);
    expect(fakeFetch).toHaveBeenCalledOnce();
  });

  it("rejects after 4 consecutive public redirects", async () => {
    const fakeResolve = async () => ["93.184.216.34"];
    const fakeFetch = vi.fn(async () => {
      return new Response("redirect", {
        status: 302,
        headers: { location: "https://example1.com/" },
      });
    });
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    await expect(fetch_("https://example.com/")).rejects.toThrow(/Too many redirects/);
    expect(fakeFetch).toHaveBeenCalledTimes(4);
  });

  it("passes through a successful public URL", async () => {
    const fakeResolve = async () => ["93.184.216.34"];
    const fakeFetch = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    const res = await fetch_("https://example.com/");
    expect(res.ok).toBe(true);
    expect(fakeFetch).toHaveBeenCalledOnce();
  });

  it("rejects IPv6 literal with private IP without calling resolver", async () => {
    const fakeResolve = vi.fn(async () => ["93.184.216.34"]);
    const fakeFetch = vi.fn();
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    await expect(fetch_("http://[::127.0.0.1]/")).rejects.toThrow(/not allowed/);
    expect(fakeResolve).not.toHaveBeenCalled();
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("allows public IPv6 literal without calling resolver", async () => {
    const fakeResolve = vi.fn(async () => ["93.184.216.34"]);
    const fakeFetch = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    const res = await fetch_("http://[2606:4700::1111]/");
    expect(res.ok).toBe(true);
    expect(fakeResolve).not.toHaveBeenCalled();
    expect(fakeFetch).toHaveBeenCalledOnce();
  });

  it("rejects when resolver returns IPv4-mapped dotted form (127.0.0.1)", async () => {
    const fakeResolve = async (host: string) => {
      if (host === "example.com") return ["::ffff:127.0.0.1"];
      return ["93.184.216.34"];
    };
    const fakeFetch = vi.fn();
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    await expect(fetch_("https://example.com/careers")).rejects.toThrow(/not allowed/);
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("rejects when resolver returns IPv4-mapped dotted form (10.0.0.1)", async () => {
    const fakeResolve = async (host: string) => {
      if (host === "example.com") return ["::ffff:10.0.0.1"];
      return ["93.184.216.34"];
    };
    const fakeFetch = vi.fn();
    vi.stubGlobal("fetch", fakeFetch);
    const fetch_ = createSafeFetch(fakeResolve);
    await expect(fetch_("https://example.com/careers")).rejects.toThrow(/not allowed/);
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});
