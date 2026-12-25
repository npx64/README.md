import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRepoUrl } from '../src/github.js';
import { base64ToBytes, bytesToBase64, cleanFileName, decode, encode } from '../src/files.js';

test('parses the ways people write a repository', () => {
  for (const input of ['a/b', 'github.com/a/b', 'https://github.com/a/b/', 'https://www.github.com/a/b.git', 'git@github.com:a/b.git', 'https://github.com/a/b?tab=readme-ov-file#x', 'https://github.com/a/b/issues/3', ' a/b ']) {
    const target = parseRepoUrl(input);
    assert.deepEqual([target?.owner, target?.repo, target?.kind], ['a', 'b', 'root'], input);
  }
  assert.deepEqual(parseRepoUrl('https://github.com/a/b/blob/main/docs/x.md'), { owner: 'a', repo: 'b', kind: 'blob', rest: ['main', 'docs', 'x.md'] });
  assert.deepEqual(parseRepoUrl('https://raw.githubusercontent.com/a/b/refs/heads/main/x.md'), { owner: 'a', repo: 'b', kind: 'blob', rest: ['main', 'x.md'] });
  assert.equal(parseRepoUrl('https://github.com/a/b/tree/dev').kind, 'tree');
  for (const input of ['', 'hello', 'https://gitlab.com/a/b', 'https://evil.com/github.com/a/b', 'github.com/a', 'https://github.com/a/..', '%%%']) assert.equal(parseRepoUrl(input), null, input);
});

test('round-trips line endings, BOM and unicode', () => {
  const bytes = new TextEncoder().encode('\ufeff# Olá 🚀\r\nline\r\n');
  const file = decode(bytes);
  assert.equal(file.text, '# Olá 🚀\nline\n');
  assert.deepEqual(encode(file.text, file), bytes);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

test('handles odd encodings and refuses binaries', () => {
  assert.match(decode(new Uint8Array([0x63, 0x61, 0x66, 0xe9])).text, /café/);
  assert.equal(decode(new Uint8Array([0xff, 0xfe, 0x41, 0])).text, 'A');
  assert.throws(() => decode(new Uint8Array([0x89, 0x50, 0, 0])));
});

test('cleans file names', () => {
  assert.equal(cleanFileName('a/b:c'), 'abc.md');
  assert.equal(cleanFileName('  '), 'README.md');
  assert.equal(cleanFileName('..'), 'README.md');
});
