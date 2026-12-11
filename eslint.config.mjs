import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Module specifiers packages/core may not load: Next.js, React, the web app's "@/" alias, the web app itself.
const CORE_FORBIDDEN = String.raw`/^(next|react|react-dom)(\/|$)|^@\/|\/apps\/|^@offerward\/web/`;

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { settings: { next: { rootDir: "apps/web" } } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "**/.next/**",
    "**/.next-demo/**",
    "**/coverage/**",
    "**/tests/fixtures/**",
    "apps/desktop/dist/**",
    "apps/desktop/release/**",
  ]),
  {
    files: ["packages/core/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { group: ["next", "next/*"], message: "packages/core must not depend on Next.js." },
          { group: ["react", "react-dom", "react/*", "react-dom/*"], message: "packages/core must not depend on React." },
          { group: ["@/*"], message: "Use relative imports inside packages/core." },
          { group: ["**/apps/**", "@offerward/web", "@offerward/web/*"], message: "packages/core must not import the web app." },
        ],
      }],
      // no-restricted-imports only sees static imports; this catches import() and require() of the same modules.
      "no-restricted-syntax": ["error",
        { selector: `ImportExpression[source.value=${CORE_FORBIDDEN}]`, message: "packages/core must not load Next.js, React or the web app (dynamic import)." },
        { selector: `CallExpression[callee.name="require"][arguments.0.value=${CORE_FORBIDDEN}]`, message: "packages/core must not load Next.js, React or the web app (require)." },
      ],
    },
  },
]);

export default eslintConfig;
