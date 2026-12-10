import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { componentProblems, serverActionProblems } from "./scan";

const WEB = path.resolve(import.meta.dirname, "..");
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const rel = (f: string) => path.relative(WEB, f);
const src = (f: string) => fs.readFileSync(f, "utf8");

describe("every core-touching entry point runs inside an account scope", () => {
  it("pages (except login) wrap their body in scoped()", () => {
    const pages = walk(path.join(WEB, "app")).filter((f) => f.endsWith("page.tsx") && !f.includes(`${path.sep}login${path.sep}`));
    expect(pages.length).toBeGreaterThanOrEqual(7);
    const bad = pages.filter((f) => !/return\s+scoped\(/.test(src(f)));
    expect(bad.map(rel)).toEqual([]);
  });

  it("API routes outside /api/auth use scopedApi() or scoped() in every handler", () => {
    const routes = walk(path.join(WEB, "app/api")).filter((f) => f.endsWith("route.ts") && !f.includes(`${path.sep}auth${path.sep}`));
    expect(routes.length).toBeGreaterThanOrEqual(3);
    expect(routes.flatMap((f) => componentProblems(src(f)).map((p) => `${rel(f)}: ${p}`))).toEqual([]);
  });

  it("every exported server action is scoped (any export syntax)", () => {
    const files = walk(path.join(WEB, "app")).filter((f) => /\.tsx?$/.test(f) && /^["']use server["']/m.test(src(f)));
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(files.flatMap((f) => serverActionProblems(src(f)).map((p) => `${rel(f)}: ${p}`))).toEqual([]);
  });

  it("every component and route handler in a core-importing server file is scoped, per function", () => {
    const files = [...walk(path.join(WEB, "app")), ...walk(path.join(WEB, "components"))].filter(
      (f) => /\.tsx?$/.test(f) && !/^["']use (client|server)["']/m.test(src(f)) && !f.includes(`${path.sep}login${path.sep}`) && !f.includes(`${path.sep}auth${path.sep}`),
    );
    expect(files.length).toBeGreaterThanOrEqual(10);
    expect(files.flatMap((f) => componentProblems(src(f)).map((p) => `${rel(f)}: ${p}`))).toEqual([]);
  });

  it("the nested BotSubmission component scopes itself", () => {
    expect(componentProblems(src(path.join(WEB, "app/applications/[id]/page.tsx")))).toEqual([]);
  });

  describe("scan negative fixtures", () => {
    const imp = `import { get } from "@offerward/core/db";\nimport { scoped } from "@/lib/session";\n`;
    it("flags an unwrapped child component next to a wrapped one", () => {
      const s = `${imp}export default async function Page() {\n  return scoped(async () => <Child />);\n}\nfunction Child() {\n  const r = get("x");\n  return <p>{r}</p>;\n}\n`;
      expect(componentProblems(s)).toEqual([expect.stringContaining("Child")]);
    });
    it("flags an unwrapped arrow component", () => {
      const s = `${imp}const Child = ({ id }: { id: number }) => {\n  return <p>{get("x", id)}</p>;\n};\n`;
      expect(componentProblems(s)).toEqual([expect.stringContaining("Child")]);
    });
    it("flags a second unwrapped route handler", () => {
      const s = `${imp}export async function GET() {\n  return scopedApi(async () => new Response("a"));\n}\nexport async function POST(req: Request) {\n  return new Response(String(get("x")));\n}\n`;
      expect(componentProblems(s)).toEqual([expect.stringContaining("POST")]);
    });
    it("flags an `export const` server action without scoped()", () => {
      const s = `"use server";\n${imp}export const doIt = async (fd: FormData) => {\n  get("x");\n};\n`;
      expect(serverActionProblems(s)).toEqual([expect.stringContaining("doIt")]);
    });
    it("flags an unwrapped default-exported action and a re-export", () => {
      expect(serverActionProblems(`"use server";\nexport default async function () {\n  return 1;\n}\n`)).toHaveLength(1);
      expect(serverActionProblems(`"use server";\nexport { other } from "./other";\n`)).toHaveLength(1);
      expect(serverActionProblems(`"use server";\nexport * from "./other";\n`)).toHaveLength(1);
    });
    it("accepts correctly scoped shapes and pure-module-only files", () => {
      expect(serverActionProblems(`"use server";\nexport const a = async (fd: FormData) => {\n  return scoped(async () => 1);\n};\nexport async function b(x: { y: number }) {\n  return scoped(() => 2);\n}\n`)).toEqual([]);
      expect(componentProblems(`import { displayStatus } from "@offerward/core/status";\nexport function Card() {\n  return <p />;\n}\n`)).toEqual([]);
    });
  });

  it("nothing imports the removed single-user helpers", () => {
    const all = walk(path.join(WEB, "app")).concat(walk(path.join(WEB, "components")), walk(path.join(WEB, "lib")));
    const bad = all.filter((f) => /\.(ts|tsx)$/.test(f) && /\b(requireUser|currentUser)\b/.test(src(f)));
    expect(bad.map(rel)).toEqual([]);
  });
});
