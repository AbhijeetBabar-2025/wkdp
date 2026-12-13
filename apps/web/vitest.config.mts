import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: { name: "web", root: import.meta.dirname, include: ["tests/*.test.ts"], env: { ANTHROPIC_CONFIG_DIR: "/nonexistent/anthropic-config", OFFERWARD_LOCAL_AI: "off" } }, // never a developer's own `ant auth login`
});
