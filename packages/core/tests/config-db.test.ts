// Opens a real database in its own temp folder, so it lives in its own file (Vitest isolates files).
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore, dataDir, resetCoreConfigForTests, rootDataDir } from "../src/config";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-cfg-"));

afterEach(() => { vi.unstubAllEnvs(); });

describe("data folder after the database is open", () => {
  it("refuses to move the data folder after the database is open", async () => {
    configureCore({ dataDir: dir });
    const { db } = await import("../src/db");
    db();
    expect(fs.existsSync(path.join(dir, "app.db"))).toBe(true);
    expect(() => configureCore({ dataDir: dir + "-other" })).toThrow(/already open/);
    expect(() => configureCore({ dataDir: dir })).not.toThrow();
    expect(rootDataDir()).toBe(dir);
    // The guard survives a test reset: the connection is still bound to `dir`.
    resetCoreConfigForTests();
    expect(() => configureCore({ dataDir: dir + "-other" })).toThrow(/already open/);
    // An env change after opening is refused loudly rather than splitting files across two folders.
    vi.stubEnv("JOB_HUNT_DATA", dir + "-env");
    expect(() => rootDataDir()).toThrow(/already open/);
    vi.stubEnv("JOB_HUNT_DATA", dir);
    expect(rootDataDir()).toBe(dir);
  });

  it("with single-account mode on, dataDir() is the root folder", () => {
    configureCore({ dataDir: dir });
    expect(dataDir()).toBe(path.resolve(rootDataDir()));
  });
});
