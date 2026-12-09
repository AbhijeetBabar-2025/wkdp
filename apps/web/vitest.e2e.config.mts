import { defineConfig } from "vitest/config";

// HTTP-level security tests against a real `next start` server (see tests/e2e/global-setup.ts).
export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    fileParallelism: false,
    include: ["tests/e2e/**/*.test.ts"],
    globalSetup: ["tests/e2e/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
