import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createParser, parseWhole, split } from '../src/render/parse.js';

/** Positions of columns and text don't matter here; structure, values and lines do. */
const simplify = (node) =>
  JSON.stringify(node, (key, value) => (key === 'position' && value ? `${value.start.line}:${value.start.offset}-${value.end.offset}` : value));

const PIECES = [
  '# Heading', 'Plain text with [ref] and [other][ref].', 'a[^n] b', '[ref]: https://x.y "t"', '[^n]: Note\n\n    more', '- one\n- two\n\n  para',
  '- item\n  ```js\n  a\n\n  # no\n  ```', '```\ncode\n\n# not a heading\n\ntext\n```', '~~~\n```\n\nword\n~~~', '````\n```\n\nword\n\n````', '<!-- a\n\n# hidden\n\n-->',
  '<div>\n\n# in div\n\n</div>', '<pre>\n\nword\n\n</pre>', '$$\na\n\nb\n$$', '> quote\n> ```\n> x', '> a\n\nword after quote', '| a | b |\n|---|---|\n| [ref] | 2 |',
  '1. a\n\n   ```\n   x\n\n   y\n   ```\n2. b', 'Setext\n===', '    indented\n\n    code', '- ```\n  unclosed', 'word\n# tight heading', '  ```\n\nword\n\n  ```', '[Ref  ]: z', '***', '<?php\n\nword ?>',
];

test('segments join back into the source', () => {
  const source = PIECES.join('\n\n');
  assert.equal(split(source, 1).map((s) => s.text).join(''), source);
});

test('segmented parsing matches a whole-document parse, including after edits', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const filler = 'Filler sentence to reach the cutting size. '.repeat(100);
  let cuts = 0;
  for (let round = 0; round < 400; round++) {
    const parse = createParser();
    const parts = Array.from({ length: 3 + random(8) }, () => (random(4) ? PIECES[random(PIECES.length)] : filler));
    for (let edit = 0; edit < 3; edit++) {
      const source = parts.join(random(5) ? '\n\n' : '\n');
      cuts += split(source).length - 1;
      assert.equal(simplify(parse(source).children), simplify(parseWhole(source).children), source.replaceAll(filler, 'FILLER'));
      parts[random(parts.length)] = random(3) ? PIECES[random(PIECES.length)] : filler;
    }
  }
  assert.ok(cuts > 500, `only ${cuts} cuts were exercised`);
});
