// Writes THIRD_PARTY_LICENSES.txt: the license (and NOTICE, when a package has one) of every package bundled
// into the app, plus the packages shipped beside it. MIT, BSD and Apache-2.0 require these texts to travel
// with every copy we distribute. Called by build.mjs with esbuild's metafiles.
import fs from "node:fs";
import path from "node:path";

const LICENSE_FILES = /^(licen[sc]e|copying)(\.(md|txt))?$/i;
const NOTICE_FILES = /^notice(\.(md|txt))?$/i;

/** The package folder for a bundled input path, or null for our own code. */
function packageDir(input) {
  // esbuild's metafile paths are relative to the working directory the build ran in.
  const parts = path.resolve(process.cwd(), input).split(path.sep);
  const i = parts.lastIndexOf("node_modules");
  if (i < 0) return null;
  const n = parts[i + 1]?.startsWith("@") ? 2 : 1;
  return parts.slice(0, i + 1 + n).join(path.sep);
}

function describe(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const files = fs.readdirSync(dir);
  const read = (re) => files.filter((f) => re.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8").trim());
  const license = typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(" OR ") : "UNKNOWN");
  return { name: pkg.name, version: pkg.version, license, texts: read(LICENSE_FILES), notices: read(NOTICE_FILES) };
}

/**
 * @param {{ repoRoot: string, metafiles: object[], shippedBeside: string[], outFile: string }} opts
 * @returns {{ count: number, missing: string[] }} packages listed, and those with no license text of their own
 */
export function writeThirdPartyLicenses({ repoRoot, metafiles, shippedBeside, outFile }) {
  const dirs = new Set();
  for (const meta of metafiles) for (const input of Object.keys(meta.inputs)) {
    const d = packageDir(input);
    if (d && fs.existsSync(path.join(d, "package.json"))) dirs.add(d);
  }
  for (const name of shippedBeside) {
    const d = path.join(repoRoot, "node_modules", name);
    if (fs.existsSync(path.join(d, "package.json"))) dirs.add(d);
  }
  const pkgs = [...dirs].map(describe).filter((p) => !p.name?.startsWith("@offerward/")).sort((a, b) => a.name.localeCompare(b.name));
  const unique = [...new Map(pkgs.map((p) => [`${p.name}@${p.version}`, p])).values()];
  const missing = unique.filter((p) => p.texts.length === 0).map((p) => `${p.name}@${p.version} (${p.license})`);
  const out = [
    "Offerward includes the following third-party software. Each is used under its own license, reproduced below.",
    "Offerward itself is licensed under the Apache License 2.0 (see LICENSE and NOTICE in the source repository).",
    "The Electron and Chromium licenses are in LICENSE.electron.txt and LICENSES.chromium.html beside this file.",
    "",
    ...unique.flatMap((p) => [
      "=".repeat(78),
      `${p.name} ${p.version}`,
      `License: ${p.license}`,
      ...(/\bOR\b/.test(p.license) && /\bMIT\b/.test(p.license) ? ["Offerward uses this package under the MIT option."] : []),
      "=".repeat(78),
      ...(p.texts.length ? p.texts : [`(This package ships no license file. Its package.json declares: ${p.license}.)`]),
      ...p.notices.flatMap((n) => ["", "--- NOTICE ---", n]),
      "",
    ]),
  ].join("\n");
  fs.writeFileSync(outFile, out);
  return { count: unique.length, missing };
}
