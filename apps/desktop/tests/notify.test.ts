import { describe, expect, it } from "vitest";
import { desktopPaths } from "../src/main/paths";
import { needsYouNotice, outcomeNotice, trayTitle } from "../src/main/notify";

const e = (result: Parameters<typeof outcomeNotice>[0]["result"], reason = "") => ({ accountId: 1, postingId: 1, company: "Acme", title: "AI Engineer", result, reason });

describe("notifications", () => {
  it("names the outcome and the job, with the reason scrubbed of personal details", () => {
    expect(outcomeNotice(e("submitted"))).toEqual({ title: "Applied", body: "AI Engineer at Acme" });
    expect(outcomeNotice(e("needs_you", "CAPTCHA for me@example.test"))).toEqual({ title: "Needs you", body: "AI Engineer at Acme: CAPTCHA for [email]" });
    expect(outcomeNotice(e("dry_run_ok"))!.title).toBe("Filled (dry run)");
    expect(outcomeNotice(e("check_manually"))!.title).toBe("Check manually");
  });
  it("stays quiet for skipped and failed runs", () => {
    expect(outcomeNotice(e("skipped"))).toBeNull();
    expect(outcomeNotice(e("failed", "timeout"))).toBeNull();
  });
  it("tells you only when more jobs need you", () => {
    expect(needsYouNotice(undefined, 3)).toBeNull();
    expect(needsYouNotice(2, 2)).toBeNull();
    expect(needsYouNotice(2, 1)).toBeNull();
    expect(needsYouNotice(0, 1)).toEqual({ title: "Offerward needs you", body: "1 job is waiting for you." });
    expect(needsYouNotice(1, 3)!.body).toBe("3 jobs are waiting for you.");
    expect([trayTitle(0), trayTitle(4)]).toEqual(["", " 4"]);
  });
});

describe("desktop paths", () => {
  it("keeps data in the app's own folder and finds the skills in development and when packaged", () => {
    const base = { resourcesPath: "/App.app/Contents/Resources", appPath: "/repo/apps/desktop", userData: "/home/Library/Application Support/Offerward" };
    expect(desktopPaths({ ...base, isPackaged: false })).toEqual({ dataDir: "/home/Library/Application Support/Offerward/data", storeDir: base.userData, skillsDirs: ["/repo/packages/core/skills"] });
    expect(desktopPaths({ ...base, isPackaged: true }).skillsDirs).toEqual(["/App.app/Contents/Resources/skills"]);
  });
});
