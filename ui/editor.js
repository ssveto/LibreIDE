import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import prettier from "prettier/standalone";
import parserBabel from "prettier/plugins/babel";
import parserEstree from "prettier/plugins/estree";

// Custom Formatter Extension
const formatCode = async (view) => {
  const currentCode = view.state.doc.toString();
  try {
    const formatted = await prettier.format(currentCode, {
      parser: "babel",
      plugins: [parserBabel, parserEstree],
      semi: true,
      singleQuote: true,
    });

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: formatted },
    });
  } catch (err) {
    console.error("Formatting error:", err);
  }
};

// Initialize Editor
export function createEditor(parentEl, initialCode = "") {
  const state = EditorState.create({
    doc: initialCode,
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      javascript(), // Code syntax folding & highlighting
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        {
          key: "Mod-Alt-l", // Keybinding to trigger format (e.g., Cmd+Option+L / Ctrl+Alt+L)
          run: (view) => {
            formatCode(view);
            return true;
          },
        },
      ]),
    ],
  });

  const view = new EditorView({ state, parent: parentEl });
  return view;
}