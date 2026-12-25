import { EditorState, EditorSelection } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars, placeholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';

const style = HighlightStyle.define([
  { tag: [t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], class: 'md-heading' },
  { tag: t.strong, class: 'md-strong' },
  { tag: t.emphasis, class: 'md-em' },
  { tag: t.strikethrough, class: 'md-strike' },
  { tag: [t.link, t.url], class: 'md-link' },
  { tag: [t.monospace], class: 'md-code' },
  { tag: [t.processingInstruction, t.contentSeparator, t.angleBracket], class: 'md-mark' },
  { tag: t.quote, class: 'md-quote' },
  { tag: [t.tagName, t.atom], class: 'md-tag' },
  { tag: t.attributeName, class: 'md-attr' },
  { tag: [t.attributeValue, t.string], class: 'md-string' },
  { tag: t.comment, class: 'md-comment' },
]);

/** Wraps each selection, or unwraps it when it already has the marks. */
function wrap(view, before, after = before, sample = '') {
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to);
      const outerFrom = range.from - before.length;
      const outer = outerFrom >= 0 && state.sliceDoc(outerFrom, range.to + after.length) === before + selected + after;
      // "*" inside "**bold**" is not italic, so leave it alone.
      const doubled = before === '*' && state.sliceDoc(outerFrom - 1, outerFrom) === '*';
      if (outer && !doubled) {
        return {
          changes: [{ from: outerFrom, to: range.from }, { from: range.to, to: range.to + after.length }],
          range: EditorSelection.range(outerFrom, outerFrom + selected.length),
        };
      }
      const body = selected || sample;
      const from = range.from + before.length;
      return { changes: { from: range.from, to: range.to, insert: before + body + after }, range: EditorSelection.range(from, from + body.length) };
    }),
    { userEvent: 'input', scrollIntoView: true },
  );
}

/** Adds a prefix to every selected line, or removes it if all of them have it. */
function prefix(view, mark, pattern) {
  const { state } = view;
  const { from, to } = state.selection.main;
  const lines = [];
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) lines.push(state.doc.line(n));
  const all = lines.every((line) => pattern.test(line.text));
  const changes = state.changes(
    lines.map((line) => (all ? { from: line.from, to: line.from + pattern.exec(line.text)[0].length } : { from: line.from, insert: mark })),
  );
  view.dispatch({ changes, selection: state.selection.map(changes, 1), userEvent: 'input', scrollIntoView: true });
}

/** Inserts a block on its own, with blank lines around it. */
function block(view, text, selectFrom, selectLength) {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const before = line.text.trim() && from > line.from ? '\n\n' : '';
  const at = before ? from : line.from;
  view.dispatch({
    changes: { from: at, to, insert: `${before}${text}\n` },
    selection: { anchor: at + before.length + selectFrom, head: at + before.length + selectFrom + selectLength },
    userEvent: 'input',
    scrollIntoView: true,
  });
}

const FORMATS = {
  bold: (view) => wrap(view, '**', '**', 'bold'),
  italic: (view) => wrap(view, '*', '*', 'italic'),
  code(view) {
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    if (selected.includes('\n')) wrap(view, '```\n', '\n```');
    else wrap(view, '`', '`', 'code');
  },
  heading(view) {
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const [match, marks = ''] = /^(#{1,6})?\s*/.exec(line.text);
    const next = marks.length >= 4 ? '' : '#'.repeat(marks.length ? marks.length + 1 : 2) + ' ';
    view.dispatch({ changes: { from: line.from, to: line.from + match.length, insert: next }, userEvent: 'input' });
  },
  link(view) {
    const { from, to } = view.state.selection.main;
    const label = view.state.sliceDoc(from, to) || 'link text';
    const anchor = from + label.length + 3;
    view.dispatch({ changes: { from, to, insert: `[${label}](https://)` }, selection: { anchor, head: anchor + 8 }, userEvent: 'input', scrollIntoView: true });
  },
  image: (view) => wrap(view, '![', '](https://)', 'alt text'),
  list: (view) => prefix(view, '- ', /^\s*[-*+] (?!\[[ x]\])/i),
  task: (view) => prefix(view, '- [ ] ', /^\s*[-*+] \[[ x]\] /i),
  quote: (view) => prefix(view, '> ', /^> ?/),
  alert: (view) => block(view, '> [!NOTE]\n> Useful information.', 12, 19),
  table: (view) => block(view, '| Column | Column |\n| --- | --- |\n| Cell | Cell |', 2, 6),
};

export function createEditor({ parent, onChange, onCursor, onScroll }) {
  const command = (name) => (view) => (FORMATS[name](view), true);
  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': 'Markdown source', spellcheck: 'false', autocapitalize: 'off' }),
    placeholder('# Project name'),
    markdown({ base: markdownLanguage, completeHTMLTags: false }),
    syntaxHighlighting(style),
    search({ top: true }),
    highlightSelectionMatches(),
    keymap.of([
      { key: 'Mod-b', run: command('bold') },
      { key: 'Mod-i', run: command('italic') },
      { key: 'Mod-e', run: command('code') },
      { key: 'Mod-k', run: command('link') },
      ...searchKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange();
      if (update.docChanged || update.selectionSet) onCursor();
    }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ extensions }) });
  view.scrollDOM.addEventListener('scroll', onScroll, { passive: true });

  return {
    view,
    getText: () => view.state.doc.toString(),
    /** Replaces the document and its undo history. */
    setText(text) {
      view.setState(EditorState.create({ doc: text, extensions }));
      view.scrollDOM.scrollTop = 0;
    },
    format(name) {
      FORMATS[name](view);
      view.focus();
    },
    cursor() {
      const { head } = view.state.selection.main;
      const line = view.state.doc.lineAt(head);
      return { line: line.number, column: head - line.from + 1 };
    },
    get lines() {
      return view.state.doc.lines;
    },
    get length() {
      return view.state.doc.length;
    },
    goToLine(number) {
      const line = view.state.doc.line(Math.min(Math.max(1, number), view.state.doc.lines));
      view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
      view.focus();
    },
    /** The source line at the top edge, with a fraction for wrapped lines. */
    topLine() {
      const top = view.scrollDOM.scrollTop;
      const block = view.lineBlockAtHeight(top);
      return view.state.doc.lineAt(block.from).number + Math.min(1, Math.max(0, (top - block.top) / block.height));
    },
    scrollToLine(position) {
      const whole = Math.min(Math.max(1, Math.floor(position)), view.state.doc.lines);
      const block = view.lineBlockAt(view.state.doc.line(whole).from);
      view.scrollDOM.scrollTop = block.top + (position - whole) * block.height;
    },
  };
}
