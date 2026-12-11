export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const path = await import("node:path");
    const { loadEnvConfig } = await import("@next/env");
    const { repoRoot } = await import("./lib/root");
    const root = repoRoot();
    loadEnvConfig(root, process.env.NODE_ENV !== "production");
    // Configure the core explicitly before anything else uses it. Real data lives at <repo>/data;
    // e2e and demo pass their own JOB_HUNT_DATA. Skills and the resume folder resolve from the
    // repo root, not from the working directory (npm -w runs us from apps/web).
    const { configureCore, coreConfig } = await import("@offerward/core/config");
    configureCore({
      dataDir: process.env.JOB_HUNT_DATA || path.join(root, "data"),
      skillsDirs: [path.join(root, "packages/core/skills"), path.join(root, "..", ".claude", "skills"), path.join(root, "..", ".agents", "skills")],
      // The demo and e2e tests pass an empty folder, so they never list the files next to the repo.
      resumeFolder: process.env.JOB_HUNT_RESUME_FOLDER || path.join(root, ".."),
    });
    // Refuse single-account mode through any route: the env flag, or core config set after configureCore.
    if (process.env.JOB_HUNT_SINGLE_ACCOUNT === "1" || coreConfig().singleAccount) {
      throw new Error("JOB_HUNT_SINGLE_ACCOUNT is for tests and CLI scripts only; the web app is multi-account.");
    }
    const { resumeActiveAccounts, startSessionSweep } = await import("@offerward/core/lifecycle");
    const n = resumeActiveAccounts();
    startSessionSweep(); // background runs only while the account has a live session: stop it when sessions expire
    if (n) console.log(`[job-hunt] resumed background work for ${n} signed-in account(s)`);
  }
}
