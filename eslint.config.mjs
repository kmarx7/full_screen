import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  // Third-party bundle shipped verbatim with the extension; linting a minified
  // file produces over a thousand findings and hides the real ones.
  globalIgnores([".next/**", ".fullsnap/**", "next-env.d.ts", "extension/vendor/**"]),
]);
