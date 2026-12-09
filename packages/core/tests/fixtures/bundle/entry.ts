// Bundled to one CommonJS file by tests/bundle.test.ts, the way the Electron main process will
// load the core (P2 carry-forward b). import.meta.url is empty in that bundle, so every path is
// passed explicitly; reaching an env/import.meta default would throw and fail the smoke.
import { configureCore } from "../../../src/config";
import { findOrCreateAccount } from "../../../src/accounts";
import { withAccount } from "../../../src/account";
import { createApplication, listApplications } from "../../../src/applications";
import { installedSkills, loadSkill } from "../../../src/skills";
import { importableFiles } from "../../../src/resumes";

const [dataDir, skillsDir, resumeFolder, mode] = process.argv.slice(2);
// "--defaults" leaves the paths to the core's defaults, which a bundle can't resolve.
configureCore(mode === "--defaults" ? { dataDir, singleAccount: false } : { dataDir, skillsDirs: [skillsDir], resumeFolder, singleAccount: false });

const account = findOrCreateAccount({ email: "Bundle@Example.test", provider: "test" });
const apps = withAccount(account, () => {
  createApplication({ company: "Bundled Co", role: "Engineer", status: "applied", source: "manual" });
  return listApplications().map((a) => a.company);
});
const result = {
  node: process.versions.node,
  email: account.email,
  apps,
  skills: installedSkills(),
  skillBody: loadSkill("smoke-skill").trim(),
  importable: withAccount(account, () => importableFiles()),
};
process.stdout.write(JSON.stringify(result));
