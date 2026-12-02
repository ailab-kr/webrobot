// The code editor: CodeMirror 6 with Python highlighting, line numbers, auto-indent, bracket matching, search,
// completion and folding (basicSetup). One EditorState per open file, so each file keeps its own undo history and
// cursor. The packages are served from this site through the page's import map (no bundler, no CDN).
import { EditorView, basicSetup } from "codemirror";
import { EditorState, StateEffect, StateField, Prec } from "@codemirror/state";
import { Decoration, keymap } from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import { indentWithTab, toggleComment } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";

// the line an error was reported on: a red background until the text changes
const setError = StateEffect.define();
const errorLine = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) if (e.is(setError)) {
      if (e.value == null) return Decoration.none;
      const line = tr.state.doc.line(Math.max(1, Math.min(tr.state.doc.lines, e.value)));
      return Decoration.set([Decoration.line({ class: "cm-errorLine" }).range(line.from)]);
    }
    return tr.docChanged ? Decoration.none : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// the student edition (kids.html): light, larger type, the default (light) highlighting
const lightTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "16px", backgroundColor: "#fffdf8", color: "#1f2638" },
  ".cm-scroller": { fontFamily: "ui-monospace, Consolas, 'D2Coding', monospace", lineHeight: "1.65" },
  ".cm-gutters": { backgroundColor: "#fbf3e4", color: "#a8957a", borderRight: "2px solid #eadfcd" },
  ".cm-activeLine": { backgroundColor: "#fff3d6" }, ".cm-activeLineGutter": { backgroundColor: "#f6e6c3" },
  ".cm-cursor": { borderLeftColor: "#3b82f6", borderLeftWidth: "2px" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "#bfdbfe !important" },
  ".cm-errorLine": { backgroundColor: "#fecdd3" },
  "&.cm-focused": { outline: "none" },
});
const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "#010409" },
  ".cm-scroller": { fontFamily: "ui-monospace, Consolas, 'D2Coding', monospace", lineHeight: "1.5" },
  ".cm-gutters": { backgroundColor: "#0b0f14", borderRight: "1px solid #21262d" },
  ".cm-activeLineGutter": { backgroundColor: "#161b22" },
  ".cm-errorLine": { backgroundColor: "#f8514933" },
  "&.cm-focused": { outline: "none" },
});

/** opts.light: the student edition's light theme. */
export function createEditor(parent, { onChange, onRun, onStop, onCursor, light = false } = {}) {
  const states = new Map();   // path -> EditorState
  let path = null, readOnly = false;

  const keys = Prec.highest(keymap.of([
    { key: "Mod-Enter", run: () => { onRun?.(); return true; } },
    { key: "F5", run: () => { onRun?.(); return true; }, preventDefault: true },
    { key: "Shift-F5", run: () => { onStop?.(); return true; }, preventDefault: true },
    { key: "Mod-s", run: () => true, preventDefault: true },          // saved already: swallow the browser's dialog
    { key: "Mod-/", run: toggleComment },
    indentWithTab,
  ]));
  const extensions = () => [
    // the student edition wraps long lines: no sideways scrolling to read a comment
    basicSetup, python(), ...(light ? [lightTheme, EditorView.lineWrapping] : [oneDark, theme]), keys, errorLine,
    indentUnit.of("    "), EditorState.tabSize.of(4),
    EditorState.readOnly.of(readOnly),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) onChange?.(path, u.state.doc.toString());
      if (u.docChanged || u.selectionSet) {
        const head = u.state.selection.main.head, line = u.state.doc.lineAt(head);
        onCursor?.(line.number, head - line.from + 1);
      }
    }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc: "", extensions: extensions() }) });

  return {
    view,
    /** Show a file; the first time with `text`, later with its own state (undo history, cursor). */
    open(p, text, { ro = false } = {}) {
      if (path) states.set(path, view.state);
      path = p; readOnly = ro;
      let st = states.get(p);
      if (!st || st.doc.toString() !== text) st = EditorState.create({ doc: text, extensions: extensions() });
      view.setState(st);
      const head = st.selection.main.head, line = st.doc.lineAt(head);
      onCursor?.(line.number, head - line.from + 1);
    },
    /** Replace a file's text (a reset); its undo history starts over. */
    reset(p, text) { states.delete(p); if (p === path) { path = null; this.open(p, text); } },
    forget(p) { states.delete(p); },
    rename(from, to) { if (states.has(from)) { states.set(to, states.get(from)); states.delete(from); } if (path === from) path = to; },
    get path() { return path; },
    get text() { return view.state.doc.toString(); },
    focus() { view.focus(); },
    /** Put the cursor on a line, scroll to it, and mark it as the error line. */
    gotoError(line) {
      const l = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line)));
      view.dispatch({ selection: { anchor: l.from }, effects: [setError.of(line), EditorView.scrollIntoView(l.from, { y: "center" })] });
      view.focus();
    },
    clearError() { view.dispatch({ effects: setError.of(null) }); },
  };
}
