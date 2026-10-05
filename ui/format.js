// Prettier-backed formatting for the code editor. Kept separate from
// editor.js so the pure helpers (support detection / indent sniffing) can be
// unit-tested without a DOM. Bundled into editor.bundle.js by esbuild.
import prettier from "prettier/standalone";
import parserBabel from "prettier/plugins/babel";
import parserEstree from "prettier/plugins/estree";
import parserTypescript from "prettier/plugins/typescript";
import parserHtml from "prettier/plugins/html";
import parserPostcss from "prettier/plugins/postcss";
import parserMarkdown from "prettier/plugins/markdown";
import parserYaml from "prettier/plugins/yaml";
import parserGraphql from "prettier/plugins/graphql";

// Every plugin Prettier can pick from, keyed off `filepath`.
const PLUGINS = [
  parserBabel,
  parserEstree,
  parserTypescript,
  parserHtml,
  parserPostcss,
  parserMarkdown,
  parserYaml,
  parserGraphql,
];

// Extensions we know how to format. Anything else is saved untouched.
const FORMAT_EXTENSIONS = new Set([
  "js", "mjs", "cjs", "jsx",
  "ts", "tsx", "mts", "cts",
  "json", "json5", "jsonc",
  "css", "scss", "less",
  "html", "htm", "vue",
  "md", "mdx", "markdown",
  "yaml", "yml",
  "graphql", "gql",
]);

export function extensionOf(fileName) {
  const base = String(fileName || "").split(/[\\/]/).pop() || "";
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function isFormatSupported(fileName) {
  return FORMAT_EXTENSIONS.has(extensionOf(fileName));
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

// Preserve the file's own indentation style: tabs vs spaces, and the space
// width (inferred as the GCD of indented line widths). Defaults to 2 spaces.
export function detectIndent(code) {
  const lines = String(code == null ? "" : code).split("\n");
  let tabLines = 0;
  let spaceLines = 0;
  let widthGcd = 0;
  let smallest = 0;

  for (const raw of lines) {
    if (!raw.trim()) continue;
    const match = raw.match(/^([ \t]+)/);
    if (!match) continue;
    const indent = match[1];
    if (indent.includes("\t")) {
      tabLines++;
      continue;
    }
    spaceLines++;
    const n = indent.length;
    widthGcd = widthGcd ? gcd(widthGcd, n) : n;
    if (n >= 2 && (smallest === 0 || n < smallest)) smallest = n;
  }

  const useTabs = tabLines > spaceLines;
  let tabWidth = 2;
  if (!useTabs) {
    if (widthGcd >= 2) tabWidth = widthGcd;
    else if (smallest >= 2) tabWidth = smallest;
    tabWidth = Math.min(8, Math.max(2, tabWidth));
  }
  return { useTabs, tabWidth };
}

// Format `code` for `fileName`. Resolves to the formatted string, `null` when
// the file type is unsupported, or rejects when Prettier cannot parse it.
export async function formatSource(code, fileName, opts = {}) {
  if (!isFormatSupported(fileName)) return null;
  const { useTabs = false, tabWidth = 2 } = opts;
  const formatted = await prettier.format(String(code == null ? "" : code), {
    filepath: fileName,
    plugins: PLUGINS,
    tabWidth,
    useTabs,
    // Keep the file's existing line endings instead of forcing LF.
    endOfLine: "auto",
    semi: true,
    singleQuote: true,
  });
  return formatted;
}
