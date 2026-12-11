// Per-function source scan used by scoping.test.ts (Ruling H).
const PURE_CORE = new Set(["status", "safe", "json"]);
const HANDLER = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const SCOPED_START = /^\s*return\s+scoped(Api)?\(/;

/** True when the file value-imports (not `import type`) any core module other than the pure allowlist. */
export function importsCoreValue(s: string): boolean {
  const re = /^import\s+(?!type\b)[^;]*?from\s+["']@offerward\/core(?:\/([\w/.-]+))?["']/gm;
  for (const m of s.matchAll(re)) if (!PURE_CORE.has(m[1] ?? "")) return true;
  return false;
}

/** Index just past the `)` that balances the `(` at `open`. */
function closeParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i + 1;
  }
  return s.length;
}

type Fn = { name: string; exported: boolean; scoped: boolean };

/** Top-level function-like declarations (declarations and `const x = [async] (...) =>`), plus whether the body opens with `return scoped(`. */
function topLevelFunctions(s: string): Fn[] {
  const out: Fn[] = [];
  const decl = /^(export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*(\w*)\s*(?:<[^>]*>)?\s*\(/gm;
  for (const m of s.matchAll(decl)) {
    const afterParams = closeParen(s, m.index + m[0].length - 1);
    const brace = s.indexOf("{", afterParams);
    out.push({ name: m[2] || "default", exported: !!m[1], scoped: brace >= 0 && SCOPED_START.test(s.slice(brace + 1, brace + 200)) });
  }
  const arrow = /^(export\s+)?const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\s*)?\(/gm;
  for (const m of s.matchAll(arrow)) {
    const afterParams = closeParen(s, m.index + m[0].length - 1);
    const rest = s.slice(afterParams, afterParams + 400);
    const body = /^\s*(?::[^=]*)?=>\s*\{([\s\S]*)/.exec(rest) ?? /^\s*(?::[^{]*)?\{([\s\S]*)/.exec(rest);
    out.push({ name: m[2], exported: !!m[1], scoped: !!body && SCOPED_START.test(body[1]) });
  }
  return out;
}

/** Problems with a `"use server"` file: every exported function must be scoped; re-exports and unknown export shapes cannot be verified. */
export function serverActionProblems(s: string): string[] {
  const problems: string[] = [];
  const fns = topLevelFunctions(s);
  for (const f of fns) if (f.exported && !f.scoped) problems.push(`action ${f.name} is not wrapped in scoped()`);
  const declared = new Set(fns.map((f) => f.name));
  for (const m of s.matchAll(/^export\s+(?:default\s+)?(?:const|let|var)\s+(\w+)/gm)) if (!declared.has(m[1])) problems.push(`export ${m[1]} is not a function this scan can verify`);
  if (/^export\s+(\*|\{[^}]*\}\s+from)/m.test(s)) problems.push("re-export from another module cannot be verified");
  if (/^export\s+default\s+(?!async\s+function|function)/m.test(s)) problems.push("export default of a non-function-declaration cannot be verified");
  if (/^export\s+\{(?![^}]*\}\s+from)/m.test(s)) problems.push("export { ... } list cannot be verified");
  return problems;
}

/** Problems with a server file that value-imports the core: components (capitalised) and route handlers must be scoped. */
export function componentProblems(s: string): string[] {
  if (!importsCoreValue(s)) return [];
  return topLevelFunctions(s)
    .filter((f) => /^[A-Z]/.test(f.name) || (f.exported && HANDLER.test(f.name)) || f.name === "default")
    .filter((f) => !f.scoped)
    .map((f) => `${f.name} touches the core but is not wrapped in scoped()/scopedApi()`);
}
