import { describe, expect, it } from "vitest";
import { displayStatus, initialStatus, nextStatus } from "../src/status";

describe("nextStatus", () => {
  it("manual status always wins", () => {
    expect(nextStatus("applied", "manual", "rejection")).toBeNull();
    expect(nextStatus("interviewing", "manual", "offer")).toBeNull();
  });
  it("rejection beats applied and interviewing", () => {
    expect(nextStatus("applied", "auto", "rejection")).toBe("rejected");
    expect(nextStatus("interviewing", "auto", "rejection")).toBe("rejected");
  });
  it("rejection does not override an offer", () => {
    expect(nextStatus("offer", "auto", "rejection")).toBeNull();
  });
  it("offer beats everything", () => {
    expect(nextStatus("rejected", "auto", "offer")).toBe("offer");
    expect(nextStatus("applied", "auto", "offer")).toBe("offer");
  });
  it("interview advances applied/contacted only", () => {
    expect(nextStatus("applied", "auto", "interview")).toBe("interviewing");
    expect(nextStatus("contacted", "auto", "interview")).toBe("interviewing");
    expect(nextStatus("rejected", "auto", "interview")).toBeNull();
  });
  it("a late confirmation never downgrades", () => {
    expect(nextStatus("interviewing", "auto", "confirmation")).toBeNull();
    expect(nextStatus("rejected", "auto", "confirmation")).toBeNull();
    expect(nextStatus("contacted", "auto", "confirmation")).toBe("applied");
  });
  it("other / recruiter emails don't change status", () => {
    expect(nextStatus("applied", "auto", "other")).toBeNull();
    expect(nextStatus("applied", "auto", "recruiter_outreach")).toBeNull();
  });
});

describe("initialStatus", () => {
  it("maps email types to colors", () => {
    expect(initialStatus("confirmation")).toBe("applied");
    expect(initialStatus("rejection")).toBe("rejected");
    expect(initialStatus("recruiter_outreach")).toBe("contacted");
    expect(initialStatus("other")).toBeNull();
  });
});

describe("displayStatus", () => {
  const now = new Date("2026-10-06T12:00:00Z");
  it("marks stale applied as ghosted", () => {
    expect(displayStatus("applied", "2026-08-01T00:00:00.000Z", now)).toBe("ghosted");
    expect(displayStatus("applied", "2026-10-01T00:00:00.000Z", now)).toBe("applied");
  });
  it("handles sqlite datetime format", () => {
    expect(displayStatus("applied", "2026-08-01 00:00:00", now)).toBe("ghosted");
  });
  it("never ghosts other statuses", () => {
    expect(displayStatus("rejected", "2020-01-01T00:00:00.000Z", now)).toBe("rejected");
  });
});
