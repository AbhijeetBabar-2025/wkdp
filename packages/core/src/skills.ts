import fs from "node:fs";
import path from "node:path";
import { coreConfig } from "./config";

// From config: the vendored copy first (works in CI), then the user's local installs.
const skillDirs = () => coreConfig().skillsDirs;

// Keyed by the search path too, so a configureCore({ skillsDirs }) never serves a stale body.
const cache = new Map<string, string>();

/** Returns a SKILL.md body (frontmatter stripped), or throws if the skill isn't installed. */
export function loadSkill(name: string): string {
  // Names become path segments: only plain skill slugs are allowed (no traversal).
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Skill "${name}" not found (invalid name).`);
  const dirs = skillDirs();
  const key = `${dirs.join("\0")}\0${name}`;
  const hit = cache.get(key);
  if (hit) return hit;
  for (const dir of dirs) {
    const file = path.join(dir, name, "SKILL.md");
    if (fs.existsSync(file)) {
      const body = fs.readFileSync(file, "utf8").replace(/^---[\s\S]*?---\s*/, "");
      cache.set(key, body);
      return body;
    }
  }
  throw new Error(`Skill "${name}" not found. Run: npx skills add Paramchoudhary/ResumeSkills -y (in ~/Documents/Resumes)`);
}

export function installedSkills(): string[] {
  for (const dir of skillDirs()) {
    if (fs.existsSync(/*turbopackIgnore: true*/ dir))
      return fs.readdirSync(/*turbopackIgnore: true*/ dir).filter((n) => fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, n, "SKILL.md")));
  }
  return [];
}
