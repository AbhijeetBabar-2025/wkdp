import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { moveOldDataFolder } from "../src/main/paths";

// The app was called WorkedUp before it was renamed Offerward: its folder moves once, so nobody starts empty.
describe("moving the pre-rename data folder", () => {
  const appData = () => fs.mkdtempSync(path.join(os.tmpdir(), "ow-appdata-"));

  it("moves WorkedUp's folder to Offerward's when only the old one exists", () => {
    const d = appData();
    fs.mkdirSync(path.join(d, "WorkedUp", "data"), { recursive: true });
    fs.writeFileSync(path.join(d, "WorkedUp", "data", "app.db"), "x");
    expect(moveOldDataFolder(d)).toBe(true);
    expect(fs.readFileSync(path.join(d, "Offerward", "data", "app.db"), "utf8")).toBe("x");
    expect(fs.existsSync(path.join(d, "WorkedUp"))).toBe(false);
  });

  it("never touches either folder once Offerward's exists", () => {
    const d = appData();
    fs.mkdirSync(path.join(d, "WorkedUp"));
    fs.mkdirSync(path.join(d, "Offerward"));
    expect(moveOldDataFolder(d)).toBe(false);
    expect(fs.existsSync(path.join(d, "WorkedUp"))).toBe(true);
  });

  it("does nothing on a fresh install", () => {
    const d = appData();
    expect(moveOldDataFolder(d)).toBe(false);
    expect(fs.readdirSync(d)).toEqual([]);
  });
});
