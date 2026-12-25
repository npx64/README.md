/**
 * Incremental Markdown parsing.
 *
 * The parser's cost grows faster than its input, so a 1 MB file parsed whole can
 * take half a minute. Instead, the source is cut where Markdown guarantees a
 * fresh start, each segment is parsed alone, and segments are reused between
 * renders. Typing re-parses a few kilobytes, whatever the size of the document.
 *
 * test/parse.test.js checks the result against a whole-document parse.
 */
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { mathFromMarkdown, mathSyntax } from './math-syntax.js';

const TARGET = 4000;

export function parseWhole(source) {
  return fromMarkdown(source, {
    extensions: [gfm(), mathSyntax],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown],
  });
}

/** Blocks that swallow blank lines, so nothing inside them may be a boundary. */
function opens(line) {
  const prefix = /^(?:[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+|[ \t]*>[ \t]?)*[ \t]*/.exec(line)[0];
  const rest = line.slice(prefix.length);
  const loose = prefix !== ''; // Perhaps inside a list or quote.
  let match;
  if ((match = /^(`{3,}(?=[^`]*$)|~{3,})/.exec(rest))) {
    const close = new RegExp(`^[ \\t>]*\\${match[1][0]}{${match[1].length},}[ \\t]*$`);
    return { loose, closes: (text) => close.test(text) };
  }
  if (/^\$\$[ \t]*$/.test(rest)) return { loose, closes: (text) => /^[ \t>]*\$\$[ \t]*$/.test(text) };
  let end;
  if (/^<!--/.test(rest)) end = /-->/;
  else if (/^<(?:script|pre|style|textarea)(?:[\s>]|$)/i.test(rest)) end = /<\/(?:script|pre|style|textarea)>/i;
  else if (/^<\?/.test(rest)) end = /\?>/;
  else if (/^<!\[CDATA\[/.test(rest)) end = /\]\]>/;
  else if (/^<![a-z]/i.test(rest)) end = />/;
  if (end && !end.test(rest)) return { loose, closes: (text) => end.test(text) };
  return null;
}

/** Returns [{ text, line }]. Every cut follows a blank line and precedes flush-left text or a heading. */
export function split(source, target = TARGET) {
  const segments = [];
  let start = 0;
  let startLine = 1;
  let position = 0;
  let number = 0;
  let blank = false;
  let open = null;
  while (position < source.length) {
    let end = source.indexOf('\n', position);
    if (end === -1) end = source.length;
    const line = source.slice(position, end);
    number++;
    if (open) {
      if (open.closes(line)) open = null;
      // A list can end and take its open fence with it. That's ambiguous here, so stop cutting.
      else if (open.loose && /^\S/.test(line)) break;
    } else {
      if (blank && position - start >= target && /^(?:#{1,6}[ \t]|[A-Za-z])/.test(line)) {
        segments.push({ text: source.slice(start, position), line: startLine });
        start = position;
        startLine = number;
      }
      open = opens(line);
    }
    blank = !line.trim();
    position = end + 1;
  }
  segments.push({ text: source.slice(start), line: startLine });
  return segments;
}

const normalize = (label) => label.replace(/[\t\n\r ]+/g, ' ').trim().toLowerCase().toUpperCase();

function bracketed(text) {
  const labels = new Map();
  for (const [, label] of text.matchAll(/\[((?:\\[\s\S]|[^[\]\\])+)\]/g)) labels.set(normalize(label), label);
  return labels;
}

/** Definitions work across the whole document, so list the ones each segment declares. */
function declared(nodes, found = []) {
  for (const node of nodes) {
    if (node.type === 'definition') found.push(normalize(node.label));
    else if (node.type === 'footnoteDefinition') found.push(normalize(`^${node.label}`));
    if (node.children) declared(node.children, found);
  }
  return found;
}

function shift(node, lines, offset) {
  const { start, end } = node.position;
  start.line += lines;
  end.line += lines;
  start.offset += offset;
  end.offset += offset;
  if (node.children) for (const child of node.children) if (child.position) shift(child, lines, offset);
}

export function createParser() {
  let cache = new Map(); // key → segments with the same text, each used once per render

  function parseSegment(text, imports, next) {
    const key = `${imports.join('\n')}\u0000${text}`;
    const segment = cache.get(key)?.pop() ?? (() => {
      // Importing a label only needs *a* definition; the real one is found after merging.
      const extra = imports.map((label) => `\n\n[${label}]: x`).join('');
      const nodes = parseWhole(text + extra).children.filter((node) => node.position.start.offset < text.length);
      return { nodes, declares: declared(nodes), labels: bracketed(text), line: 1, offset: 0 };
    })();
    if (!next.has(key)) next.set(key, []);
    next.get(key).push(segment);
    return segment;
  }

  return function parse(source) {
    const parts = split(source);
    if (parts.length === 1) {
      cache = new Map();
      return parseWhole(source);
    }
    const next = new Map();
    const segments = parts.map((part) => parseSegment(part.text, [], next));
    const declaredIn = new Set(segments.flatMap((segment) => segment.declares));
    const children = [];
    let offset = 0;
    parts.forEach((part, index) => {
      let segment = segments[index];
      if (declaredIn.size) {
        const own = new Set(segment.declares);
        const imports = [...segment.labels].filter(([label]) => declaredIn.has(label) && !own.has(label)).map(([, raw]) => raw);
        if (imports.length) segment = parseSegment(part.text, imports, next);
      }
      if (segment.line !== part.line || segment.offset !== offset) {
        for (const node of segment.nodes) shift(node, part.line - segment.line, offset - segment.offset);
        segment.line = part.line;
        segment.offset = offset;
      }
      children.push(...segment.nodes);
      offset += part.text.length;
    });
    cache = next;
    return { type: 'root', children };
  };
}
