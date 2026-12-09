import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore } from "../src/config";
import { run } from "../src/db";
import { deleteResume } from "../src/resumes";

describe("deleteResume", () => {
  it("never deletes a file outside the account's resume folder, even with a shared prefix", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-del-"));
    configureCore({ dataDir: root });
    const sibling = path.join(root, "resumes-evil"); // shares the "resumes" prefix
    fs.mkdirSync(sibling);
    const victim = path.join(sibling, "keep.pdf");
    fs.writeFileSync(victim, "x");
    const id = run("INSERT INTO resumes(filename, path, text, is_default) VALUES('keep.pdf', ?, '', 0)", victim);
    deleteResume(id);
    expect(fs.existsSync(victim)).toBe(true);
  });
});
