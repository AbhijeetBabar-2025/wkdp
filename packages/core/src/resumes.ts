import fs from "node:fs";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import { coreConfig, dataDir } from "./config";
import { all, get, run } from "./db";

export type Resume = { id: number; filename: string; path: string; text: string; is_default: number; created_at: string };

const resumeDir = () => path.join(dataDir(), "resumes");
/** The folder that holds your existing resume collection (the repo's parent by default), or null for none. */
export const sourceFolder = () => coreConfig().resumeFolder;

export async function extractText(filename: string, buf: Buffer): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".pdf") {
    const parser = new PDFParse({ data: buf });
    try {
      return (await parser.getText()).text.trim();
    } finally {
      await parser.destroy();
    }
  }
  if (ext === ".docx") return (await mammoth.extractRawText({ buffer: buf })).value.trim();
  if (ext === ".txt" || ext === ".md") return buf.toString("utf8").trim();
  throw new Error(`Unsupported file type ${ext} — use PDF, DOCX or TXT`);
}

export function listResumes(): Resume[] {
  return all<Resume>("SELECT * FROM resumes ORDER BY is_default DESC, created_at DESC");
}

export async function saveResume(filename: string, buf: Buffer): Promise<number> {
  const safe = path.basename(filename).replace(/[^\w.\- ()]/g, "_");
  const text = await extractText(safe, buf);
  if (!text) throw new Error(`${safe}: no extractable text (scanned image?)`);
  const dir = resumeDir();
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${Date.now()}-${safe}`);
  fs.writeFileSync(dest, buf);
  const isFirst = !get("SELECT 1 FROM resumes LIMIT 1");
  return run("INSERT INTO resumes(filename, path, text, is_default) VALUES(?, ?, ?, ?)", safe, dest, text, isFirst ? 1 : 0);
}

/** Files in ~/Documents/Resumes that look like resumes and aren't imported yet. */
export function importableFiles(): string[] {
  const src = sourceFolder();
  if (src === null) return [];
  const existing = new Set(listResumes().map((r) => r.filename));
  return fs
    .readdirSync(src)
    .filter((f) => /\.(pdf|docx)$/i.test(f) && !/backup/i.test(f) && !existing.has(f))
    .sort();
}

export async function importFromFolder(files: string[]): Promise<{ imported: number; errors: string[] }> {
  const src = sourceFolder();
  if (src === null) return { imported: 0, errors: [] };
  const allowed = new Set(importableFiles());
  let imported = 0;
  const errors: string[] = [];
  // Only plain filenames from the listing (no path traversal). Newest first, so the
  // most recently edited resume becomes the default when none exists yet.
  const picked = files
    .filter((f) => allowed.has(f))
    .sort((a, b) => fs.statSync(path.join(src, b)).mtimeMs - fs.statSync(path.join(src, a)).mtimeMs);
  for (const f of picked) {
    try {
      await saveResume(f, fs.readFileSync(path.join(src, f)));
      imported++;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  return { imported, errors };
}

export function setDefaultResume(id: number) {
  run("UPDATE resumes SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END", id);
}

export function deleteResume(id: number) {
  const r = get<Resume>("SELECT * FROM resumes WHERE id = ?", id);
  if (!r) return;
  const rel = path.relative(path.resolve(resumeDir()), path.resolve(r.path));
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) fs.rmSync(r.path, { force: true });
  run("DELETE FROM resumes WHERE id = ?", id);
}
