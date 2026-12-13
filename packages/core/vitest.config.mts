import { defineConfig } from "vitest/config";

export default defineConfig({
  // ANTHROPIC_CONFIG_DIR points nowhere so a developer's own `ant auth login` never counts as Claude being set up,
  // and OFFERWARD_LOCAL_AI=off so a developer's running LM Studio or Ollama never counts as a local model.
  // AUTO_APPLY_ENABLED is pinned so a host kill-switch (CI sets it to 0 for the e2e server) can't
  // switch off the engine loop these unit tests drive; tests that need it off use configureCore.
  test: { name: "core", include: ["tests/**/*.test.ts"], root: import.meta.dirname, env: { JOB_HUNT_SINGLE_ACCOUNT: "1", AUTO_APPLY_ENABLED: "1", ANTHROPIC_CONFIG_DIR: "/nonexistent/anthropic-config", OFFERWARD_LOCAL_AI: "off" } },
});
