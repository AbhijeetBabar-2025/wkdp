import { afterEach, describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-events-"));
});

import { coreEvents, needsYouCount, primeNeedsYou, sanitizeError } from "../src/events";
import { setPostingState, upsertPosting } from "../src/discovery/postings";

const listeners: Array<[string, (e: unknown) => void]> = [];
const on = <K extends Parameters<typeof coreEvents.on>[0]>(k: K, fn: (e: never) => void) => { coreEvents.on(k, fn as never); listeners.push([k, fn as never]); };
afterEach(() => { for (const [k, fn] of listeners.splice(0)) coreEvents.off(k as never, fn as never); });

describe("sanitizeError", () => {
  it("strips emails, phone numbers, query strings and long text", () => {
    const s = sanitizeError("failed for jane.doe@example.com at +1 (303) 555-0100 via https://x.com/a?token=abc " + "x".repeat(400));
    expect(s).not.toMatch(/jane\.doe|555-0100|token=abc/);
    expect(s).toContain("[email]");
    expect(s).toContain("[phone]");
    expect(s.length).toBeLessThanOrEqual(300);
  });
});

describe("sanitizeError precision", () => {
  it.each(["Failed at 2026-10-07 with HTTP 503", "id 1234567890", "items 100 200 300 400"])("leaves %s unchanged", (m) => {
    expect(sanitizeError(m)).toBe(m);
  });
  it.each(["+1 (303) 555-0100", "303.555.0100", "303-555-0100", "+44 20 7946 0958"])("redacts phone %s", (ph) => {
    expect(sanitizeError(`call ${ph} now`)).toBe("call [phone] now");
  });
  it("redacts everything after ? or # in a URL", () => {
    expect(sanitizeError("GET https://x.com/a#frag?token=1 failed")).toBe("GET https://x.com/a?[redacted] failed");
    expect(sanitizeError("GET https://x.com/a?t=1#f failed")).toBe("GET https://x.com/a?[redacted] failed");
  });
  it("redacts API keys", () => {
    expect(sanitizeError("bad key sk-ant-api03-abcdefghijklmnopqrstuv end")).toBe("bad key [key] end");
    expect(sanitizeError("bad key sk-abcdefghijklmnopqrstuvwx end")).toBe("bad key [key] end");
  });
  it("redacts bearer tokens", () => {
    expect(sanitizeError("header Authorization: Bearer abc.DEF-123_x= rejected")).toBe("header Authorization: Bearer [token] rejected");
  });
  it("hides home directory user names", () => {
    expect(sanitizeError("ENOENT /Users/jane/Documents/x.pdf")).toBe("ENOENT ~/Documents/x.pdf");
    expect(sanitizeError("ENOENT /home/bob/.cache/y")).toBe("ENOENT ~/.cache/y");
  });
});

describe("primeNeedsYou", () => {
  it("records a baseline silently so the first change after launch emits", () => {
    const counts: number[] = [];
    on("needsYou:changed", (e: { count: number }) => counts.push(e.count));
    primeNeedsYou();
    expect(counts).toEqual([]);
    const { id } = upsertPosting({ source: "favorite", sourceRef: "ev:prime", company: "Prime", title: "Engineer", location: "Remote", remote: true, url: null, applyUrl: "https://boards.greenhouse.io/prime/jobs/1", ats: "greenhouse", board: "prime", atsJobId: "1", description: "", postedAt: null });
    setPostingState(id, "needs_you", "Missing: phone");
    expect(counts).toEqual([needsYouCount()]);
    const base = needsYouCount();
    primeNeedsYou(); // no-op once a baseline exists
    setPostingState(id, "skipped", null);
    expect(counts).toEqual([base, base - 1]);
  });
});

describe("listeners are isolated", () => {
  it("a throwing listener doesn't stop other listeners or the emitter", () => {
    const seen: number[] = [];
    on("needsYou:changed", () => { throw new Error("listener bug"); });
    on("needsYou:changed", (e: { count: number }) => seen.push(e.count));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => coreEvents.emit("needsYou:changed", { accountId: 0, count: 3 })).not.toThrow();
    expect(seen).toEqual([3]);
    err.mockRestore();
  });
});

describe("needsYou:changed", () => {
  it("fires when a posting moves into and out of needs-you, not on unrelated changes", () => {
    const counts: number[] = [];
    on("needsYou:changed", (e: { count: number }) => counts.push(e.count));
    const { id } = upsertPosting({ source: "favorite", sourceRef: "ev:1", company: "Acme", title: "Engineer", location: "Remote", remote: true, url: null, applyUrl: "https://boards.greenhouse.io/acme/jobs/1", ats: "greenhouse", board: "acme", atsJobId: "1", description: "", postedAt: null });
    const before = needsYouCount();
    setPostingState(id, "matched", null);
    setPostingState(id, "needs_you", "Missing: phone");
    setPostingState(id, "skipped", "Skipped by you");
    expect(counts).toEqual([before + 1, before]);
  });
});
