import fs from "node:fs";
import path from "node:path";

/** The npm-workspaces root (where data/, .env and demo-data/ live), found by walking up from `from`. */
export function repoRoot(from: string = process.cwd()): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const pkg = path.join(dir, "package.json");
    if (fs.existsSync(pkg) && JSON.parse(fs.readFileSync(pkg, "utf8")).workspaces) return dir;
    if (path.dirname(dir) === dir) throw new Error(`Repo root not found from ${from}`);
  }
}
