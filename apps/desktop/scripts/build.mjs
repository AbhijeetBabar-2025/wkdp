// Builds the desktop app into dist/: the main process and the bridge as CommonJS for Electron's Node 24,
// and the window's React code for the browser. The core is bundled in (it is TypeScript source with no
// build of its own); only packages that load their own files at run time stay outside.
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { writeThirdPartyLicenses } from "./licenses.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
// electron is the runtime; playwright and pdf-parse resolve their own browsers, workers and data files.
const EXTERNAL = ["electron", "playwright", "playwright-core", "pdf-parse", "chromium-bidi"];
const prod = process.env.NODE_ENV !== "development";

fs.rmSync(dist, { recursive: true, force: true });
// Licence comments are dropped from the bundle; the full texts go in THIRD_PARTY_LICENSES.txt instead.
const common = { bundle: true, logLevel: "warning", sourcemap: prod ? false : "inline", legalComments: "none", metafile: true };

const results = await Promise.all([
  build({ ...common, entryPoints: [path.join(root, "src/main/index.ts")], outfile: path.join(dist, "main.cjs"), platform: "node", format: "cjs", target: "node24", external: EXTERNAL,
    // import.meta.url is empty in CommonJS; the main process passes every path to configureCore itself.
    logOverride: { "empty-import-meta": "silent" } }),
  build({ ...common, entryPoints: [path.join(root, "src/preload.ts")], outfile: path.join(dist, "preload.cjs"), platform: "node", format: "cjs", target: "node24", external: ["electron"] }),
  build({ ...common, entryPoints: [path.join(root, "src/renderer/main.tsx")], outfile: path.join(dist, "renderer", "app.js"), platform: "browser", format: "iife", target: "chrome140", jsx: "automatic",
    minify: prod, define: { "process.env.NODE_ENV": JSON.stringify(prod ? "production" : "development") } }),
]);
// The packages shipped beside the bundle (electron-builder copies the app's dependencies) and what they pull in.
const shippedBeside = ["playwright", "playwright-core", "pdf-parse", "pdfjs-dist", "@napi-rs/canvas", "@napi-rs/canvas-darwin-arm64"];
const lic = writeThirdPartyLicenses({ repoRoot: path.resolve(root, "../.."), metafiles: results.map((r) => r.metafile), shippedBeside, outFile: path.join(dist, "THIRD_PARTY_LICENSES.txt") });
if (lic.missing.length) console.warn(`[licenses] ${lic.missing.length} package(s) ship no license file of their own:`, lic.missing.join(", "));
for (const f of ["index.html", "styles.css"]) fs.copyFileSync(path.join(root, "src/renderer", f), path.join(dist, "renderer", f));
fs.cpSync(path.join(root, "assets"), path.join(dist, "assets"), { recursive: true });
console.log("built", path.relative(process.cwd(), dist) || dist);
