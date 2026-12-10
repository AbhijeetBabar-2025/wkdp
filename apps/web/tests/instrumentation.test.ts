import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@next/env", () => ({ loadEnvConfig: vi.fn() }));
vi.mock("@offerward/core/config", () => ({ configureCore: vi.fn(), coreConfig: () => ({ singleAccount: false }) }));
vi.mock("@offerward/core/lifecycle", () => ({ resumeActiveAccounts: vi.fn(() => 0), startSessionSweep: vi.fn() }));

import { configureCore } from "@offerward/core/config";
import { resumeActiveAccounts, startSessionSweep } from "@offerward/core/lifecycle";
import { register } from "../instrumentation";
import path from "node:path";
import { repoRoot } from "../lib/root";

afterEach(() => vi.unstubAllEnvs());

describe("instrumentation register()", () => {
  it("resumes signed-in accounts and starts the expired-session sweep", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", "");
    await register();
    expect(resumeActiveAccounts).toHaveBeenCalledTimes(1);
    expect(startSessionSweep).toHaveBeenCalledTimes(1);
  });

  it("the resume import folder is the one next to the repo, unless the demo or tests give their own", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", "");
    vi.stubEnv("JOB_HUNT_RESUME_FOLDER", "");
    await register();
    expect(vi.mocked(configureCore).mock.lastCall![0].resumeFolder).toBe(path.join(repoRoot(), ".."));
    vi.stubEnv("JOB_HUNT_RESUME_FOLDER", "/tmp/empty-resumes");
    await register();
    expect(vi.mocked(configureCore).mock.lastCall![0].resumeFolder).toBe("/tmp/empty-resumes");
  });
});
