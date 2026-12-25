/** GitHub shows YAML front matter as a table above the document. */
const PATTERN = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

const text = (value) => ({ type: 'text', value });
const el = (tagName, children) => ({ type: 'element', tagName, properties: {}, children });

export function splitFrontMatter(source) {
  const match = PATTERN.exec(source);
  if (!match) return { body: source };
  const rows = [];
  for (const line of match[1].split('\n')) {
    const pair = /^([\w.-]+):(?:[ \t]+(.*))?$/.exec(line);
    if (pair) rows.push([pair[1], (pair[2] ?? '').replace(/^(["'])(.*)\1$/, '$2')]);
    else if (/^\s*(#.*)?$/.test(line)) continue;
    else if (rows.length) rows.at(-1)[1] += (rows.at(-1)[1] ? ' ' : '') + line.trim().replace(/^- /, '');
    else return { body: source }; // Not YAML: an ordinary rule followed by text.
  }
  if (!rows.length) return { body: source };
  return {
    // Blank lines keep every later line number intact for scroll sync.
    body: match[0].replace(/[^\n]/g, '') + source.slice(match[0].length),
    table: el('table', [
      el('thead', [el('tr', rows.map(([key]) => el('th', [text(key)])))]),
      el('tbody', [el('tr', rows.map(([, value]) => el('td', [text(value)])))]),
    ]),
  };
}
