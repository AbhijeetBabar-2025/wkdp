import fs from "node:fs";
import path from "node:path";

// Where the desktop app keeps its data and finds the core's skills and site guides. Everything is
// passed to configureCore explicitly: a bundled main process has no source location to default from.

export type PathInputs = { isPackaged: boolean; resourcesPath: string; appPath: string; userData: string };

export function desktopPaths(p: PathInputs) {
  // Packaged: electron-builder copies packages/core/{skills,apply-guides} into Resources.
  // Development: apps/desktop → the repo's packages/core. The guides sit beside the skills folder either way.
  const skills = p.isPackaged ? path.join(p.resourcesPath, "skills") : path.resolve(p.appPath, "../../packages/core/skills");
  return { dataDir: path.join(p.userData, "data"), storeDir: p.userData, skillsDirs: [skills] };
}

/** The app was called WorkedUp before it became Offerward. Moves that folder to the new name once, so an
 *  existing install keeps its data; never when the new folder already exists. True if it moved. */
export function moveOldDataFolder(appData: string): boolean {
  const from = path.join(appData, "WorkedUp");
  const to = path.join(appData, "Offerward");
  if (fs.existsSync(to) || !fs.existsSync(from)) return false;
  fs.renameSync(from, to);
  return true;
}
