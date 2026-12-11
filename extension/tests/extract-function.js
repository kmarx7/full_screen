import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const sources = new Map();
const sourceOf = (file) => {
  if (!sources.has(file)) sources.set(file, readFileSync(resolve(here, "..", file), "utf8"));
  return sources.get(file);
};

// popup.js is a plain browser script that touches the DOM at load time, so it
// cannot be imported. Lift individual functions out of the real source instead,
// so the tests exercise exactly what ships.
export function extractFunction(name, file) {
  // Callers also pass this to Array#map, which hands over the index here.
  const sourceFile = typeof file === "string" ? file : "popup.js";
  const popupSource = sourceOf(sourceFile);
  const start = popupSource.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in ${sourceFile}`);

  // Step over the parameter list first — a destructured parameter opens a brace
  // that is not the function body.
  let depth = 0;
  let i = popupSource.indexOf("(", start);
  for (; i < popupSource.length; i += 1) {
    if (popupSource[i] === "(") depth += 1;
    else if (popupSource[i] === ")" && --depth === 0) break;
  }

  depth = 0;
  for (i = popupSource.indexOf("{", i); i < popupSource.length; i += 1) {
    if (popupSource[i] === "{") depth += 1;
    else if (popupSource[i] === "}" && --depth === 0) return popupSource.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces while extracting ${name}`);
}
