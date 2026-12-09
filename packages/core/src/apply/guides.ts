import fs from "node:fs";
import path from "node:path";
import { coreConfig } from "../config";

// Site guides for the apply agent: one Markdown file per ATS in packages/core/apply-guides, with
// front matter (name, hosts, optional confirm regex, optional open query settings) and site notes for the model as the body.

export type Guide = { name: string; hosts: string[]; confirm: RegExp | null; open: string; body: string };

/** Beside the core's vendored skills folder, so a host that configures skillsDirs needs no new setting. */
const defaultDir = () => path.join(coreConfig().skillsDirs[0], "..", "apply-guides");

export function parseGuide(text: string): Guide {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error("Site guide has no front matter (--- name/hosts --- block at the top).");
  const meta = new Map<string, string>();
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) meta.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
  }
  const name = meta.get("name") ?? "";
  const hosts = (meta.get("hosts") ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!name) throw new Error("Site guide front matter needs a name.");
  if (!hosts.length) throw new Error(`Site guide "${name}" front matter needs hosts.`);
  const confirm = meta.get("confirm");
  return { name, hosts, confirm: confirm ? new RegExp(confirm, "i") : null, open: meta.get("open") ?? "", body: m[2].trim() };
}

export function listGuides(dir = defaultDir()): Guide[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(/*turbopackIgnore: true*/ dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => parseGuide(fs.readFileSync(/*turbopackIgnore: true*/ path.join(dir, f), "utf8")));
}

export function guideFor(ats: string, dir?: string): Guide | null {
  return listGuides(dir).find((g) => g.name === ats) ?? null;
}

/**
 * The link the agent opens: the guide's `open` query settings set on the posting's link (iCIMS: in_iframe=1 serves
 * the form without the wrapper page whose iframe the agent can't see into). The link's other settings are kept.
 */
export function guideOpenUrl(guide: Guide, url: string): string {
  if (!guide.open) return url;
  try {
    const u = new URL(url);
    for (const [k, v] of new URLSearchParams(guide.open)) u.searchParams.set(k, v);
    return u.toString();
  } catch {
    return url;
  }
}

/** The agent may only be on https pages of the guide's hosts (or their subdomains); file: only for offline test fixtures. */
export function guideHostAllowed(guide: Guide, url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return coreConfig().flags.allowFileUrls;
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return guide.hosts.some((g) => h === g || h.endsWith(`.${g}`));
  } catch {
    return false;
  }
}
