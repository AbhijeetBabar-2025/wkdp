import { defineConfig } from "vitest/config";

// Launches the built app (npm run test:desktop builds it first). Needs a display, so it runs on a Mac, not in CI yet.
export default defineConfig({
  test: { name: "desktop-launch", include: ["tests/launch/**/*.test.ts"], root: import.meta.dirname, testTimeout: 120_000, hookTimeout: 120_000, fileParallelism: false },
});
