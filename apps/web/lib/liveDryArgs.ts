/** `live:dry` arguments: the job URL, plus optional `--email you@x.com`, `--resume <file>` and `--app-browser` (in any order). */
export function parseLiveDryArgs(args: string[]): { url: string | null; email: string | null; resume: string | null; appBrowser: boolean } {
  const flag = (name: string, what: string) => {
    const i = args.indexOf(name);
    if (i < 0) return { i, value: null };
    const value = args[i + 1];
    if (!value || value.startsWith("--")) throw new Error(`${name} needs ${what}, e.g. ${name} ${name === "--email" ? "you@example.com" : "~/Documents/Resumes/me.pdf"}`);
    return { i, value };
  };
  const email = flag("--email", "an address");
  const resume = flag("--resume", "a file");
  // Skip each flag's value; with no flag there is nothing to skip.
  const taken = new Set([email.i, resume.i].filter((i) => i >= 0).map((i) => i + 1));
  const url = args.find((a, i) => !a.startsWith("--") && !taken.has(i)) ?? null;
  return { url, email: email.value, resume: resume.value, appBrowser: args.includes("--app-browser") };
}
