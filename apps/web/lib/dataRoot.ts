import path from "node:path";
import { repoRoot } from "./root";

/** The root data folder the app uses: JOB_HUNT_DATA (absolute) when set and non-blank, else <repo>/data. */
export function dataRootFor(env: Record<string, string | undefined> = process.env, root: string = repoRoot()): string {
  const set = env.JOB_HUNT_DATA?.trim();
  return set ? path.resolve(set) : path.join(root, "data");
}
