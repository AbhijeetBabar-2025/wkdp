import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("onboarding docs", () => {
  it("AGENTS.md covers layout, commands, data rules, account scope and safety rules", () => {
    const s = read("AGENTS.md");
    for (const must of ["packages/core", "apps/web", "npm run test:e2e", "withAccount", "scoped(", "JOB_HUNT_SINGLE_ACCOUNT", "VACUUM INTO", "only when the user clicks Send", "CAPTCHA", "linkedin.com", "docs/superpowers/specs"])
      expect(s, must).toContain(must);
    expect(s).toContain("BEGIN:nextjs-agent-rules");
  });

  it("the offerward-dev skill has frontmatter and the core recipes", () => {
    const s = read(".claude/skills/offerward-dev/SKILL.md");
    expect(s).toMatch(/^---\nname: offerward-dev\ndescription: .+\n---/);
    for (const must of ["withAccount", "scoped(", "scopedApi(", "npm run typecheck", "globalThis"]) expect(s, must).toContain(must);
  });

  it("the skill's run-it-safely recipe copies the multi-account layout, not one app.db (m9)", () => {
    const s = read(".claude/skills/offerward-dev/SKILL.md");
    const step = s.slice(s.indexOf("**Run it safely.**"), s.indexOf("5. **Before committing:**"));
    for (const must of ["accounts.db", "users/<id>/app.db", "guest/", "legacy", "VACUUM INTO"]) expect(step, must).toContain(must);
  });

  it("README and .env.example document the new settings", () => {
    const readme = read("README.md");
    for (const must of ["/api/auth/google/callback", "LOCAL_SIGNIN", "accounts.db"]) expect(readme, must).toContain(must);
    expect(readme).not.toContain("JOB_HUNT_DB");
    const env = read(".env.example");
    expect(env).toContain("LOCAL_SIGNIN");
    expect(env).not.toContain("JOB_HUNT_DB");
  });
});
