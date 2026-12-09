import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { guideFor, guideHostAllowed, guideOpenUrl, listGuides, parseGuide } from "../../src/apply/guides";

describe("site guides", () => {
  it("parses front matter and body", () => {
    const g = parseGuide("---\nname: demo\nhosts: a.example.com, b.example.com\nconfirm: thanks\n---\nFill it.\n");
    expect(g).toEqual({ name: "demo", hosts: ["a.example.com", "b.example.com"], confirm: /thanks/i, open: "", body: "Fill it." });
  });

  it("rejects a guide without a name or hosts", () => {
    expect(() => parseGuide("---\nname: x\n---\nbody")).toThrow(/hosts/);
    expect(() => parseGuide("no front matter")).toThrow(/front matter/);
  });

  it("ships guides for the new ATSs and Workday", () => {
    expect(listGuides().map((g) => g.name).sort()).toEqual(["icims", "recruitee", "smartrecruiters", "workable", "workday"]);
    expect(guideFor("icims")).toMatchObject({ hosts: ["icims.com"], open: "in_iframe=1" });
    expect(guideFor("workday")?.hosts).toContain("myworkdayjobs.com");
    expect(guideFor("greenhouse")).toBeNull();
    expect(guideFor("__proto__")).toBeNull();
  });

  it("open: query settings added to the link the agent opens, keeping the link's own", () => {
    const g = parseGuide("---\nname: i\nhosts: icims.com\nopen: in_iframe=1\n---\n");
    expect(guideOpenUrl(g, "https://careers-acme.icims.com/jobs/1/x/job")).toBe("https://careers-acme.icims.com/jobs/1/x/job?in_iframe=1");
    expect(guideOpenUrl(g, "https://careers-acme.icims.com/jobs/1/x/job?mode=job&in_iframe=0")).toBe("https://careers-acme.icims.com/jobs/1/x/job?mode=job&in_iframe=1");
    expect(guideOpenUrl(parseGuide("---\nname: w\nhosts: w.test\n---\n"), "https://a.w.test/j?x=1")).toBe("https://a.w.test/j?x=1");
    expect(guideOpenUrl(g, "not a url")).toBe("not a url");
  });

  it("reads guides from a given folder", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-guides-"));
    fs.writeFileSync(path.join(dir, "x.md"), "---\nname: x\nhosts: x.test\n---\nHi");
    fs.writeFileSync(path.join(dir, "notes.txt"), "ignored");
    expect(listGuides(dir).map((g) => g.name)).toEqual(["x"]);
  });

  it("allows only https pages on the guide's hosts or their subdomains", () => {
    const g = parseGuide("---\nname: r\nhosts: recruitee.com\n---\n");
    expect(guideHostAllowed(g, "https://acme.recruitee.com/o/x/c/new")).toBe(true);
    expect(guideHostAllowed(g, "https://recruitee.com/")).toBe(true);
    expect(guideHostAllowed(g, "http://acme.recruitee.com/")).toBe(false);
    expect(guideHostAllowed(g, "https://evilrecruitee.com/")).toBe(false);
    expect(guideHostAllowed(g, "https://accounts.google.com/")).toBe(false);
    expect(guideHostAllowed(g, "not a url")).toBe(false);
  });
});
