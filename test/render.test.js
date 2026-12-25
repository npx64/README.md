import assert from 'node:assert/strict';
import { test } from 'node:test';
import { common, createStarryNight } from '@wooorm/starry-night';
import { emoji, icons } from '../build/assets.js';
import { createRenderer } from '../src/render/renderer.js';

const renderer = createRenderer({
  emoji,
  icon: (name) => icons[name],
  loadHighlighter: () => createStarryNight(common),
  loadExtraGrammars: async () => (await import('../src/render/languages.js')).extraGrammars,
  loadKatex: async () => (await import('katex')).default,
});
const repo = { owner: 'o', repo: 'r', ref: 'main', dir: 'docs', private: false };

async function run(source, options, method = 'render') {
  for (;;) {
    const result = renderer[method](source, options);
    if (!result.pending.size) return { ...result, html: result.blocks.map((b) => b.html).join('\n') };
    await Promise.all(result.pending);
  }
}
const html = async (source, options) => (await run(source, options)).html;

test('drops every script vector', async () => {
  const out = await html(`<script>alert(1)</script>
<img src=x onerror=alert(1)>
<a href="javascript:alert(1)">a</a> <a href="java&#10;script:alert(1)">b</a>

[c](javascript:alert(1)) [d](data:text/html,x)

<iframe srcdoc="<script>alert(1)</script>"></iframe>
<style>body{display:none}</style>
<p style="position:fixed" class="topbar" onclick="x()">styled</p>
<svg><script>alert(1)</script></svg>
<form action="https://evil.example"><input type="text" name="p"><button>go</button></form>
<math><mtext><img src=x onerror=alert(1)></mtext></math>
`);
  assert.doesNotMatch(out, /<script|onerror|onclick|javascript:|data:text|<iframe|<style|style=|topbar|<form|type="text"|display:none/i);
  assert.match(out, /styled/);
});

test('ids are prefixed so content cannot clobber the page', async () => {
  assert.match(await html('<p id="preview" name="x">a</p>'), /id="user-content-preview"/);
});

test('headings get GitHub slugs, including duplicates and emoji', async () => {
  const out = await html('# :rocket: Getting Started!\n\n## A `b` c\n\n## A `b` c\n\n# 中文 Título');
  for (const slug of ['rocket-getting-started', 'a-b-c', 'a-b-c-1', '中文-título']) assert.match(out, new RegExp(`id="user-content-${slug}"`));
  assert.match(out, /🚀 Getting Started!/);
});

test('alerts follow GitHub rules', async () => {
  for (const type of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
    assert.match(await html(`> [!${type}]\n> Body`), new RegExp(`markdown-alert-${type.toLowerCase()}`));
  }
  assert.match(await html('> [!note]\n>\n> - list'), /markdown-alert-note[\s\S]*<li[^>]*>list/);
  assert.match(await html('> [!NOTE] same line'), /<blockquote>/);
  assert.match(await html('> [!NOPE]\n> x'), /<blockquote>/);
  assert.match(await html('> [!NOTE]'), /<blockquote>/);
});

test('dollar signs in prose are not math', async () => {
  const out = await html('It costs $5 to $10, or $5 and US$6. Use `$a$`. \\$x$');
  assert.doesNotMatch(out, /<math/);
  assert.match(out, /\$5 to \$10/);
});

test('math in every syntax GitHub accepts', async () => {
  for (const source of ['$a_b$', '($x$)', '$`a*b`$', '$$x$$', '$$\na\n- b\n$$', '```math\nx^2\n```', '> $$\n> x\n> $$']) {
    assert.match(await html(source), /<math/, source);
  }
  assert.match(await html('$\\frac{1$ x'), /rs-error/);
});

test('GFM: tables, strikethrough, autolinks, tasks, footnotes', async () => {
  const out = await html('| a | b |\n|:-:|--:|\n| `x\\|y` | 2 |\n\n~~gone~~ ~one~ www.example.com\n\n- [x] done\n- [ ] todo\n\nNote[^1]\n\n[^1]: Foot');
  assert.match(out, /<th align="center">a/);
  assert.match(out, /<code>x\|y<\/code>/);
  assert.match(out, /<del>gone<\/del> <del>one<\/del>/);
  assert.match(out, /href="http:\/\/www\.example\.com"/);
  assert.match(out, /type="checkbox" checked disabled/);
  assert.match(out, /id="user-content-fn-1"/);
});

test('Markdown inside HTML blocks', async () => {
  const out = await html('<details>\n<summary>More</summary>\n\n**bold**\n\n```js\nlet a\n```\n\n</details>\n\nafter');
  assert.match(out, /<details>\s*<summary>More<\/summary>[\s\S]*<strong>bold<\/strong>[\s\S]*pl-k[\s\S]*<\/details>\s*<p>after/);
});

test('highlights common and extra languages, and leaves unknown ones plain', async () => {
  assert.match(await html('```ts\nconst a = 1\n```'), /highlight-source-ts/);
  assert.match(await html('```dockerfile\nFROM node\n```'), /highlight-source-dockerfile/);
  assert.match(await html('```nonsense\na < b\n```'), /<pre><code>a &#x3C; b/);
  assert.match(await html('```mermaid\ngraph TD\n```'), /rs-mermaid/);
});

test('resolves relative URLs against the repository', async () => {
  const out = await html(
    '![a](img/a.png) ![b](/b.png) ![c](../c.png) [d](guide.md#x) [e](/LICENSE) [f](#here) ![g](https://github.com/o/r/blob/main/g.png?raw=true) [h](../../../issues)',
    { repo },
  );
  for (const url of [
    'raw.githubusercontent.com/o/r/main/docs/img/a.png', 'raw.githubusercontent.com/o/r/main/b.png', 'raw.githubusercontent.com/o/r/main/c.png',
    'github.com/o/r/blob/main/docs/guide.md#x', 'github.com/o/r/blob/main/LICENSE', 'raw.githubusercontent.com/o/r/main/g.png', 'github.com/o/r/issues',
  ]) assert.ok(out.includes(`"https://${url}"`), url);
  assert.match(out, /href="#here"/);
});

test('loose files never request relative URLs from this origin', async () => {
  const { html: out, missingImages } = await run('![a](/api/auth/logout) [b](/api/x) <picture><source srcset="/x.png"><img src="y.png"></picture>');
  assert.equal(missingImages, 2);
  assert.doesNotMatch(out, / src="\/|href="\/|srcset="\//);
});

test('private repositories load images through the API', async () => {
  assert.match(await html('![a](img/a%20b.png)', { repo: { ...repo, private: true } }), /data-repo-path="docs\/img\/a b\.png"/);
});

test('front matter becomes a table and keeps line numbers', async () => {
  const { blocks } = await run('---\ntitle: "Hi"\ntags:\n  - a\n  - b\n---\n\n# Head');
  assert.match(blocks[0].html, /<th>title<\/th>[\s\S]*<td>Hi<\/td><td>a b<\/td>/);
  assert.equal(blocks[1].line, 8);
  assert.match(await html('---\nJust text here\n---'), /<hr>/);
});

test('line numbers are relative inside a block', async () => {
  const { blocks } = await run('para\n\n<div align="center">\n\n# Title\n\ntext\n\n</div>\n');
  assert.deepEqual(blocks.map((b) => b.line), [1, 3]);
  assert.match(blocks[1].html, /data-l="2"[\s\S]*data-l="4"/);
});

test("accepts GitHub's HTML without trusting it", async () => {
  const { html: out } = await run(
    `<div class="markdown-heading"><h1 class="heading-element">Hi</h1><a id="user-content-hi" class="anchor" href="#hi"><svg class="octicon octicon-link" viewBox="0 0 16 16"><path d="M0"></path></svg></a></div>
<div class="highlight highlight-source-js"><pre><span class="pl-k">const</span></pre></div><p><math-renderer class="js-inline-math">$x$</math-renderer></p><pre lang="mermaid"><code>graph TD</code></pre><img src=x onerror=alert(1)><script>1</script>`,
    {}, 'renderGithubHtml',
  );
  assert.match(out, /id="user-content-hi"/);
  assert.match(out, /pl-k/);
  assert.match(out, /<math/);
  assert.match(out, /rs-mermaid/);
  assert.doesNotMatch(out, /onerror|<script/);
});

test('survives awkward input', async () => {
  for (const source of ['', '\n\n', '```', '<div', '[', '$$', '| a', '>', '\u0000', '<!-- x', '***'.repeat(500), '['.repeat(2000), '> '.repeat(200) + 'x']) await html(source);
});

test('a 1 MB document renders in reasonable time', async () => {
  const part = '## Section\n\nSome **bold** text with `code`, a [link](https://example.com) and :tada:.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<div>\n\nhi\n\n</div>\n\n';
  const started = performance.now();
  await html(part.repeat(Math.ceil(1_000_000 / part.length)));
  const ms = performance.now() - started;
  console.log(`1 MB: ${Math.round(ms)} ms`);
  assert.ok(ms < 15000);
});
