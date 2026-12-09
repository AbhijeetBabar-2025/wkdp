import path from "node:path";

/** Absolute path into packages/core/tests/fixtures, independent of the process cwd. */
export const fixturePath = (...parts: string[]) => path.join(import.meta.dirname, "..", "fixtures", ...parts);
