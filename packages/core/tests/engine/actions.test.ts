import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-actions-"));
});

const m = vi.hoisted(() => ({ watchFavorites: vi.fn(), ingestFeeds: vi.fn(), watchCompanies: vi.fn(), runMatching: vi.fn() }));
vi.mock("../../src/discovery/favorites", async (orig) => ({ ...(await orig<typeof import("../../src/discovery/favorites")>()), watchFavorites: m.watchFavorites }));
vi.mock("../../src/discovery/feeds", async (orig) => ({ ...(await orig<typeof import("../../src/discovery/feeds")>()), ingestFeeds: m.ingestFeeds }));
vi.mock("../../src/discovery/companies", async (orig) => ({ ...(await orig<typeof import("../../src/discovery/companies")>()), watchCompanies: m.watchCompanies }));
vi.mock("../../src/engine/pipeline", async (orig) => ({ ...(await orig<typeof import("../../src/engine/pipeline")>()), runMatching: m.runMatching }));

import { checkNow, dismissCheckManually, markAppliedManually, parseAiCap, queuePosting, saveAnswers, savePrefs, skipPosting, validId } from "../../src/engine/actions";
import { getPosting, setPostingState, upsertPosting } from "../../src/discovery/postings";
import { getPref, setPref } from "../../src/engine/prefs";
import { getAnswers } from "../../src/apply/answers";
import { all, run } from "../../src/db";

const add = (t: string, ats = "greenhouse") =>
  upsertPosting({ source: "favorite", sourceRef: `a:${t}`, company: "Acme", title: t, location: null, remote: true, url: null, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${t}`, ats, board: "x", atsJobId: t, description: "JD", postedAt: null }).id;

describe("posting actions (shared by the web app and the desktop app)", () => {
  it("validId accepts only positive integers", () => {
    expect([1, 42].every(validId)).toBe(true);
    expect([0, -1, 1.5, "1", null, NaN].some(validId)).toBe(false);
  });

  it("queues a fillable posting in dry run unless live is asked for after the dry-run window", () => {
    const id = add("q1");
    setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
    expect(queuePosting(id, true)).toBe(true);
    expect(getPosting(id)).toMatchObject({ state: "queued", mode: "dry_run" });
    setPref("dry_run_until", new Date(Date.now() - 1000).toISOString());
    expect(queuePosting(id, true)).toBe(true);
    expect(getPosting(id)).toMatchObject({ mode: "live" });
  });

  it("never re-queues or skips a posting whose run may have submitted, or one being filled right now", () => {
    const sent = add("q2");
    run("INSERT INTO apply_runs(posting_id, mode, started_at, result) VALUES(?, 'live', ?, 'submitting')", sent, new Date().toISOString());
    setPostingState(sent, "needs_you", "x");
    expect(queuePosting(sent, false)).toBe(false);
    expect(skipPosting(sent)).toBe(false);
    expect(getPosting(sent)!.state).toBe("needs_you");

    const busy = add("q3");
    run("INSERT INTO apply_runs(posting_id, mode, started_at) VALUES(?, 'live', ?)", busy, new Date().toISOString());
    expect(queuePosting(busy, false)).toBe(false);
    expect(skipPosting(busy)).toBe(true); // allowed mid-run: the engine re-reads the state before Submit
  });

  it("refuses sites it can't fill and unknown ids", () => {
    expect(queuePosting(add("q4", "remotive"), false)).toBe(false);
    expect(queuePosting(999_999, false)).toBe(false);
    expect(queuePosting(-1, false)).toBe(false);
  });

  it("marks applied once, only from an eligible state, and links the application", () => {
    const id = add("m1");
    expect(markAppliedManually(id)).toBe(false); // state 'new'
    setPostingState(id, "needs_you", "x");
    expect(markAppliedManually(id)).toBe(true);
    expect(markAppliedManually(id)).toBe(false);
    expect(all("SELECT origin FROM applications WHERE posting_id = ?", id)).toEqual([{ origin: "manual" }]);
    expect(getPosting(id)!.state).toBe("applied");
  });

  it("dismisses only a check-manually posting", () => {
    const id = add("d1");
    expect(dismissCheckManually(id)).toBe(false);
    setPostingState(id, "check_manually", "x");
    expect(dismissCheckManually(id)).toBe(true);
    expect(getPosting(id)).toMatchObject({ state: "skipped", state_reason: "You confirmed it wasn't submitted" });
  });

  it("saves preferences from plain values: blanks keep numbers, unticked boxes turn off", () => {
    setPref("min_score", "80");
    savePrefs({ titles: "AI engineer", min_score: "", daily_cap: "5", remote_ok: "on" });
    expect([getPref("titles"), getPref("min_score"), getPref("daily_cap"), getPref("remote_ok"), getPref("agent_submit")]).toEqual(["AI engineer", "80", "5", "1", "0"]);
  });

  it("parses the monthly AI limit", () => {
    expect(parseAiCap(" ")).toEqual({ ok: true, value: "" });
    expect(parseAiCap("12.345")).toEqual({ ok: true, value: "12.35" });
    for (const bad of ["0", "-1", "abc", "100001"]) expect(parseAiCap(bad).ok).toBe(false);
  });

  it("saves only known answer fields, capped in length", () => {
    saveAnswers({ email: "me@example.test", not_a_field: "x", city: "y".repeat(900) });
    const a = getAnswers();
    expect(a.email).toBe("me@example.test");
    expect(a.city).toHaveLength(500);
    expect(a).not.toHaveProperty("not_a_field");
  });

  it("check now discovers, matches and sums up, listing source errors", async () => {
    m.watchFavorites.mockResolvedValue({ added: 2, errors: [] });
    m.ingestFeeds.mockResolvedValue({ added: 1, errors: ["remotive: 503"] });
    m.watchCompanies.mockResolvedValue({ added: 0, errors: [] });
    m.runMatching.mockResolvedValue({ queued: 1, needsYou: 0, filtered: 2, skipped: 0 });
    expect(await checkNow()).toEqual({ ok: false, message: "3 new postings · 1 queued · 0 for you to apply · 2 filtered · 0 skipped · remotive: 503" });
    m.watchFavorites.mockRejectedValue(new Error("offline"));
    expect(await checkNow()).toEqual({ ok: false, message: "offline" });
  });
});
