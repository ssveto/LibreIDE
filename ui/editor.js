import { EditorState } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  syntaxHighlighting,
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  StreamLanguage,
} from "@codemirror/language";
import {
  autocompletion,
  completionKeymap,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import {
  search as cmSearch,
  searchKeymap,
  highlightSelectionMatches,
  openSearchPanel,
  closeSearchPanel,
  searchPanelOpen,
} from "@codemirror/search";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { MergeView } from "@codemirror/merge";
import { tags as t, tagHighlighter, highlightTree } from "@lezer/highlight";
import { formatSource, detectIndent, isFormatSupported } from "./format.js";

// Official language support
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { sass } from "@codemirror/lang-sass";
import { less } from "@codemirror/lang-less";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { yaml } from "@codemirror/lang-yaml";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { rust } from "@codemirror/lang-rust";
import { go } from "@codemirror/lang-go";
import { php } from "@codemirror/lang-php";
import { vue } from "@codemirror/lang-vue";

// StreamParser modes (tree-shaken per-mode)
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { csharp, kotlin } from "@codemirror/legacy-modes/mode/clike";

// ---------- Shared token colors (editor + search) ----------

const TOKEN_SPECS = [
  { tag: t.comment, color: "#6b7280", fontStyle: "italic", class: "tok-comment" },
  { tag: [t.lineComment, t.blockComment, t.docComment], color: "#6b7280", fontStyle: "italic", class: "tok-comment" },
  { tag: [t.keyword, t.operatorKeyword, t.definitionKeyword, t.self, t.modifier], color: "#c792ea", class: "tok-keyword" },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "#ff7bd5", class: "tok-control" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "#c3e88d", class: "tok-string" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: "#f78c6c", class: "tok-number" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "#82aaff", class: "tok-function" },
  { tag: [t.propertyName, t.attributeName], color: "#c792ea", class: "tok-property" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName, t.standard(t.tagName)], color: "#ffcb6b", class: "tok-type" },
  { tag: [t.definition(t.variableName), t.definition(t.propertyName), t.definition(t.function(t.variableName))], color: "#82aaff", class: "tok-def" },
  { tag: t.variableName, color: "#eeffff", class: "tok-variable" },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket, t.derefOperator], color: "#89ddff", class: "tok-operator" },
  { tag: [t.meta, t.processingInstruction, t.annotation], color: "#89ddff", class: "tok-meta" },
  { tag: [t.heading, t.strong], color: "#82aaff", fontWeight: "bold", class: "tok-heading" },
  { tag: t.emphasis, fontStyle: "italic", class: "tok-emphasis" },
  { tag: [t.link, t.url], color: "#89ddff", textDecoration: "underline", class: "tok-link" },
  { tag: [t.escape, t.special(t.string)], color: "#89ddff", class: "tok-escape" },
  { tag: t.invalid, color: "#ff5370", class: "tok-invalid" },
  { tag: t.deleted, color: "#ff5370", textDecoration: "line-through", class: "tok-deleted" },
  { tag: t.inserted, color: "#c3e88d", textDecoration: "underline", class: "tok-inserted" },
  { tag: t.changed, color: "#ffcb6b", class: "tok-changed" },
];

const EDITOR_HIGHLIGHT = HighlightStyle.define(
  TOKEN_SPECS.map(({ class: _cls, ...spec }) => spec)
);

// Search snippets are rendered as DOM, so we only need class names.
const SEARCH_HIGHLIGHTER = tagHighlighter(
  TOKEN_SPECS.map((s) => ({ tag: s.tag, class: s.class }))
);

// ---------- Theme ----------

const EDITOR_THEME = EditorView.theme(
  {
    "&": {
      color: "#e5e5ea",
      backgroundColor: "#1c1c1e",
      fontSize: "12px",
    },
    ".cm-content": {
      caretColor: "#5e9eff",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#5e9eff" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "rgba(10, 132, 255, 0.32)",
    },
    ".cm-gutters": {
      backgroundColor: "#1c1c1e",
      color: "#636366",
      border: "none",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(94, 158, 255, 0.12)",
      color: "#a1a1a6",
    },
    ".cm-activeLine": { backgroundColor: "rgba(94, 158, 255, 0.07)" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px", minWidth: "32px" },
    ".cm-foldGutter .cm-gutterElement": { padding: "0 2px" },
    ".cm-matchingBracket, .cm-nonmatchingBracket": {
      backgroundColor: "rgba(10, 132, 255, 0.28)",
      outline: "1px solid #5e9eff",
    },
    ".cm-selectionMatch": {
      backgroundColor: "rgba(255, 203, 107, 0.24)",
      outline: "1px solid rgba(255, 203, 107, 0.45)",
    },
    ".cm-searchMatch": { backgroundColor: "rgba(255, 203, 107, 0.32)" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "rgba(94, 158, 255, 0.45)" },
    ".cm-panels": { backgroundColor: "#2c2c2e", color: "#e5e5ea" },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid #3a3a3c" },
    ".cm-tooltip": {
      backgroundColor: "#2c2c2e",
      border: "1px solid #3a3a3c",
      color: "#e5e5ea",
    },
    ".cm-tooltip-autocomplete ul li[aria-selected]": {
      backgroundColor: "#0a84ff",
      color: "#ffffff",
    },
    ".cm-indentation-marker": { color: "rgba(255, 255, 255, 0.09)" },
    ".cm-indentation-marker.active": { color: "rgba(94, 158, 255, 0.55)" },
  },
  { dark: true }
);

// ---------- Language registry ----------

const EXT_TO_ID = {
  js: "js", mjs: "js", cjs: "js", jsx: "jsx", ts: "ts", tsx: "tsx",
  json: "json", html: "html", htm: "html", vue: "vue", svelte: "svelte",
  css: "css", scss: "scss", less: "less", sass: "sass",
  md: "md", mdx: "md", markdown: "md",
  py: "py", rb: "rb", go: "go", rs: "rs", java: "java", kt: "kt", kts: "kt",
  cs: "cs", c: "c", h: "h", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "hpp",
  php: "php", xml: "xml", yaml: "yaml", yml: "yml", toml: "toml",
  ini: "ini", cfg: "cfg", conf: "conf",
  sh: "sh", bash: "bash", zsh: "zsh", fish: "fish", ps1: "ps1", bat: "bat",
  sql: "sql",
};

const LANG_FACTORIES = {
  js: () => javascript(),
  jsx: () => javascript({ jsx: true }),
  ts: () => javascript({ typescript: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  json: () => json(),
  html: () => html(),
  htm: () => html(),
  vue: () => vue(),
  svelte: () => html(),
  css: () => css(),
  scss: () => sass({ indented: false }),
  sass: () => sass({ indented: true }),
  less: () => less(),
  md: () => markdown(),
  py: () => python(),
  rb: () => StreamLanguage.define(ruby),
  go: () => go(),
  rs: () => rust(),
  java: () => java(),
  kt: () => StreamLanguage.define(kotlin),
  kts: () => StreamLanguage.define(kotlin),
  cs: () => StreamLanguage.define(csharp),
  c: () => cpp(),
  h: () => cpp(),
  cpp: () => cpp(),
  cc: () => cpp(),
  cxx: () => cpp(),
  hpp: () => cpp(),
  php: () => php(),
  xml: () => xml(),
  yaml: () => yaml(),
  yml: () => yaml(),
  toml: () => StreamLanguage.define(toml),
  ini: () => StreamLanguage.define(properties),
  cfg: () => StreamLanguage.define(properties),
  conf: () => StreamLanguage.define(properties),
  sh: () => StreamLanguage.define(shell),
  bash: () => StreamLanguage.define(shell),
  zsh: () => StreamLanguage.define(shell),
  fish: () => StreamLanguage.define(shell),
  ps1: () => StreamLanguage.define(shell),
  bat: () => StreamLanguage.define(shell),
  sql: () => sql(),
};

export function languageIdForFilename(fileName) {
  const base = String(fileName || "").split(/[\\/]/).pop() || "";
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
  return EXT_TO_ID[ext] || "text";
}

function resolveId(input) {
  const s = String(input || "").toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LANG_FACTORIES, s)) return s;
  return languageIdForFilename(s);
}

export function languageSupportFor(input) {
  const id = resolveId(input);
  const factory = LANG_FACTORIES[id];
  return factory ? factory() : null;
}

function parserFor(id) {
  const factory = LANG_FACTORIES[id];
  if (!factory) return null;
  try {
    const support = factory();
    const language = support && support.language ? support.language : support;
    return language && language.parser ? language.parser : null;
  } catch {
    return null;
  }
}

// ---------- Static highlighting for search snippets ----------

function plainRuns(lines) {
  return lines.map((line) => [{ text: line, cls: null }]);
}

/**
 * Tokenize `code` into per-line runs of `{ text, cls }`. Falls back to plain
 * text for unknown languages or parse failures. Purely presentational.
 */
export function highlightLines(code, input) {
  const lines = String(code == null ? "" : code).split("\n");
  const parser = parserFor(resolveId(input));
  if (!parser) return plainRuns(lines);

  let tree;
  try {
    tree = parser.parse(String(code));
  } catch {
    return plainRuns(lines);
  }

  const text = String(code);
  const classes = new Array(text.length).fill(null);
  try {
    highlightTree(tree, SEARCH_HIGHLIGHTER, (from, to, cls) => {
      for (let i = from; i < to && i < classes.length; i++) classes[i] = cls;
    });
  } catch {
    return plainRuns(lines);
  }

  let pos = 0;
  return lines.map((line) => {
    const runs = [];
    let runStart = 0;
    let runCls = null;
    for (let i = 0; i < line.length; i++) {
      const cls = classes[pos + i] || null;
      if (cls !== runCls) {
        if (i > runStart) runs.push({ text: line.slice(runStart, i), cls: runCls });
        runStart = i;
        runCls = cls;
      }
    }
    runs.push({ text: line.slice(runStart), cls: runCls });
    pos += line.length + 1; // + newline
    return runs;
  });
}

// ---------- Formatting (Prettier) ----------

// Documents above this size are skipped: Prettier's parse runs on the
// renderer's main thread, and a generated/minified file can freeze the whole
// shell for seconds. `formatEditor` reports this as `skipped`, and Save falls
// back to writing the unformatted content.
const MAX_FORMAT_BYTES = 512 * 1024;

// Format the whole document in place. Preserves the file's indentation style and
// the cursor/scroll. Returns:
//   { ok: true, formatted }        formatting applied (or already clean)
//   { ok: false, skipped: true }   unsupported file type or oversized document
//   { ok: false, error }           Prettier could not parse the document
export async function formatEditor(view, fileName) {
  if (!view) return { ok: false, skipped: true };
  if (!isFormatSupported(fileName)) return { ok: false, skipped: true };

  const code = view.state.doc.toString();
  if (new TextEncoder().encode(code).length > MAX_FORMAT_BYTES) {
    console.warn('Formatting skipped: document too large');
    return { ok: false, skipped: true };
  }
  const { useTabs, tabWidth } = detectIndent(code);
  let formatted;
  try {
    formatted = await formatSource(code, fileName, { useTabs, tabWidth });
  } catch (err) {
    console.error("Formatting error:", err);
    return { ok: false, error: err };
  }
  if (formatted == null) return { ok: false, skipped: true };

  // Formatting is async; keystrokes typed during the await would be silently
  // lost when the whole document is replaced. If the doc moved underneath us,
  // skip rather than clobber the newer content.
  if (formatted !== code) {
    if (view.state.doc.toString() !== code) {
      console.warn('Formatting skipped: document changed during formatting');
      return { ok: false, skipped: true };
    }
    const head = view.state.selection.main.head;
    const scrollTop = view.scrollDOM ? view.scrollDOM.scrollTop : 0;
    const scrollLeft = view.scrollDOM ? view.scrollDOM.scrollLeft : 0;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: formatted },
    });
    const pos = Math.min(head, view.state.doc.length);
    view.dispatch({ selection: { anchor: pos } });
    if (view.scrollDOM) {
      view.scrollDOM.scrollTop = scrollTop;
      view.scrollDOM.scrollLeft = scrollLeft;
    }
  }
  return { ok: true, formatted };
}

// ---------- Editor ----------

export function createEditor(parentEl, initialCode = "", opts = {}) {
  const language = opts.fileName ? languageSupportFor(opts.fileName) : null;

  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged && typeof opts.onChange === "function") {
      opts.onChange(update.state.doc.toString());
    }
    if (
      (update.selectionSet || update.docChanged || update.focusChanged) &&
      typeof opts.onCursor === "function"
    ) {
      const pos = update.state.selection.main.head;
      const line = update.state.doc.lineAt(pos);
      opts.onCursor({ line: line.number, col: pos - line.from + 1 });
    }
  });

  const state = EditorState.create({
    doc: initialCode,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      indentUnit.of("  "),
      EditorState.tabSize.of(2),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      foldGutter(),
      indentationMarkers(),
      highlightSelectionMatches(),
      cmSearch({ top: true }),
      syntaxHighlighting(EDITOR_HIGHLIGHT),
      EDITOR_THEME,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
        {
          key: "Mod-Alt-l",
          run: (view) => {
            formatEditor(view, opts.fileName);
            return true;
          },
        },
      ]),
      ...(language ? [language] : []),
      updateListener,
    ],
  });

  const view = new EditorView({ state, parent: parentEl });

  if (typeof opts.onCursor === "function") {
    const pos = view.state.selection.main.head;
    const line = view.state.doc.lineAt(pos);
    opts.onCursor({ line: line.number, col: pos - line.from + 1 });
  }

  return view;
}

// ---------- In-file search & replace (Ctrl/Cmd+F) ----------

export function editorSearchOpen(view) {
  return Boolean(view && searchPanelOpen(view.state));
}

export function toggleEditorSearch(view) {
  if (!view) return false;
  if (searchPanelOpen(view.state)) {
    closeSearchPanel(view);
    view.focus();
    return false;
  }
  openSearchPanel(view);
  const input = view.dom.querySelector(".cm-panels .cm-textfield");
  if (input) input.focus();
  return true;
}

// Move the cursor to a 1-based line/column and center it in the viewport.
// Every "open in code editor" entry point uses this so the relevant part of the
// file is actually visible, not just selected off-screen.
export function scrollEditorToLine(view, line, col = 1) {
  if (!view) return;
  try {
    const doc = view.state.doc;
    const lineNo = Math.min(Math.max(1, Number(line) || 1), doc.lines);
    const info = doc.line(lineNo);
    const column = Math.max(1, Number(col) || 1);
    const anchor = Math.min(info.from + (column - 1), info.to);
    view.dispatch({
      selection: { anchor },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
  } catch {}
}

// ---------- Merge / diff review ----------

// Read-only extensions for the "before" side of the merge. The "after" side
// stays a normal editable editor so the reviewer can fix the proposal inline.
function mergeBaseExtensions(language) {
  return [
    syntaxHighlighting(EDITOR_HIGHLIGHT),
    EDITOR_THEME,
    ...(language ? [language] : []),
  ];
}

/**
 * Mount a side-by-side diff (`original` on the left, `proposed` on the right).
 * The proposed document is editable; `getMergeDoc` reads it back for apply.
 * Returns the `MergeView` (call `destroyMergeView` when unmounting).
 */
export function createMergeView(parentEl, original, proposed, opts = {}) {
  const language = opts.fileName ? languageSupportFor(opts.fileName) : null;
  const collapse = opts.collapseUnchanged === false
    ? undefined
    : { margin: opts.collapseMargin ?? 3, minSize: opts.collapseMinSize ?? 4 };

  return new MergeView({
    parent: parentEl,
    a: {
      doc: String(original == null ? "" : original),
      extensions: [
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
        lineNumbers(),
        ...mergeBaseExtensions(language),
      ],
    },
    b: {
      doc: String(proposed == null ? "" : proposed),
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        indentUnit.of("  "),
        EditorState.tabSize.of(2),
        ...mergeBaseExtensions(language),
      ],
    },
    highlightChanges: true,
    gutter: true,
    ...(collapse ? { collapseUnchanged: collapse } : {}),
  });
}

// The current (possibly hand-edited) proposed document.
export function getMergeDoc(mergeView) {
  if (!mergeView || !mergeView.b) return null;
  return mergeView.b.state.doc.toString();
}

export function destroyMergeView(mergeView) {
  try {
    if (mergeView) mergeView.destroy();
  } catch {
    // Detach failures are harmless.
  }
}
