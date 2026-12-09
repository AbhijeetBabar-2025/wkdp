import { describe, expect, it } from "vitest";
import { parseLiveDryArgs } from "../lib/liveDryArgs";

describe("live:dry arguments", () => {
  const url = "https://jobs.smartrecruiters.com/Devoteam/744000163236781-x";
  it("takes the URL when it is the only argument", () => {
    expect(parseLiveDryArgs([url])).toEqual({ url, email: null, resume: null, appBrowser: false });
  });
  it("takes the URL before or after --email", () => {
    expect(parseLiveDryArgs([url, "--email", "a@x.com"])).toEqual({ url, email: "a@x.com", resume: null, appBrowser: false });
    expect(parseLiveDryArgs(["--email", "a@x.com", url])).toEqual({ url, email: "a@x.com", resume: null, appBrowser: false });
  });
  it("--resume names a resume file to use for the run", () => {
    expect(parseLiveDryArgs([url, "--resume", "/cv/me.pdf", "--email", "a@x.com"])).toEqual({ url, email: "a@x.com", resume: "/cv/me.pdf", appBrowser: false });
    expect(() => parseLiveDryArgs([url, "--resume"])).toThrow(/--resume needs a file/);
  });
  it("--app-browser uses the app's own browser profile (its sign-ins), in any position", () => {
    expect(parseLiveDryArgs(["--app-browser", url])).toEqual({ url, email: null, resume: null, appBrowser: true });
    expect(parseLiveDryArgs([url, "--email", "a@x.com", "--app-browser"])).toMatchObject({ url, email: "a@x.com", appBrowser: true });
  });
  it("no URL, or --email without an address, is an error the user can read", () => {
    expect(parseLiveDryArgs([])).toEqual({ url: null, email: null, resume: null, appBrowser: false });
    expect(() => parseLiveDryArgs([url, "--email"])).toThrow(/--email needs an address/);
  });
});
