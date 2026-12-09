import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/core", "apps/web", "apps/desktop"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["packages/core/src/**/*.ts"],
      exclude: ["packages/core/src/claude.ts", "packages/core/src/browser/driver.ts"],
      thresholds: { lines: 80, functions: 70, branches: 70, statements: 75 },
    },
  },
});
