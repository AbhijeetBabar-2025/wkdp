import { defineConfig } from "vitest/config";

export default defineConfig({
  // ANTHROPIC_CONFIG_DIR points nowhere so a developer's own `ant auth login` never counts as Claude being set up,
  // and OFFERWARD_LOCAL_AI=off so a developer's running LM Studio or Ollama never counts as a local model.
  test: { name: "desktop", include: ["tests/**/*.test.ts"], exclude: ["tests/launch/**"], root: import.meta.dirname, env: { ANTHROPIC_CONFIG_DIR: "/nonexistent/anthropic-config", OFFERWARD_LOCAL_AI: "off" } },
});
