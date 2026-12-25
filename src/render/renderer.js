/**
 * Markdown → GitHub-flavoured HTML.
 *
 * Runs in a worker (and in Node, for tests), so it never touches the DOM. Output
 * is a list of top-level blocks rather than one string, which lets the page
 * patch only what changed.
 *
 * Order matters for safety: user HTML is parsed, then sanitised, and only then
 * decorated with our own markup (icons, colours, math).
 */
import { toHast } from 'mdast-util-to-hast';
import { raw } from 'hast-util-raw';
import { sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { toString } from 'hast-util-to-string';
import GithubSlugger from 'github-slugger';
import { mathToHast } from './math-syntax.js';
import { createParser } from './parse.js';
import { githubHtmlSchema, readmeSchema } from './schema.js';
import { splitFrontMatter } from './front-matter.js';
import { resolveImage, resolveLink, resolveSrcSet } from './urls.js';

const ALERTS = {
  note: ['Note', 'info'],
  tip: ['Tip', 'light-bulb'],
  important: ['Important', 'report'],
  warning: ['Warning', 'alert'],
  caution: ['Caution', 'stop'],
};
const INLINE = new Set(
  'a b br code del em i img input ins kbd picture q s samp span strike strong sub sup tt var ruby g-emoji svg'.split(' '),
);
/** Elements that carry a line number for scroll sync. */
const MAPPED = new Set('p h1 h2 h3 h4 h5 h6 li tr pre blockquote details div table'.split(' '));
const CACHE_LIMIT = 600;

const el = (tagName, properties, children = []) => ({ type: 'element', tagName, properties, children });
const text = (value) => ({ type: 'text', value });
const isEl = (node, name) => node?.type === 'element' && (!name || node.tagName === name);
const hasClass = (node, name) => Array.isArray(node.properties?.className) && node.properties.className.includes(name);

function hasRaw(node) {
  return node.type === 'raw' || (node.children?.some(hasRaw) ?? false);
}

/**
 * @param {object} deps
 * @param {Record<string,string>} deps.emoji      shortcode → character or image URL
 * @param {(name: string) => string} deps.icon    octicon name → SVG markup
 * @param {() => Promise<object>} deps.loadHighlighter
 * @param {() => Promise<object>} deps.loadExtraGrammars
 * @param {() => Promise<object>} deps.loadKatex
 */
export function createRenderer({ emoji, icon, loadHighlighter, loadExtraGrammars, loadKatex }) {
  const cache = new Map();
  const parse = createParser();
  const ready = {};
  const loading = {};

  /** Starts a lazy load; the caller renders a plain version until it resolves. */
  function need(name, load, pending) {
    if (name in ready) return ready[name];
    loading[name] ??= load().then(
      (value) => (ready[name] = value ?? null),
      (error) => {
        console.error(`Could not load ${name}`, error);
        ready[name] = null;
      },
    );
    pending.add(loading[name]);
    return undefined;
  }

  function cached(key, make) {
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const value = make();
    cache.set(key, value);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    return value;
  }

  function highlight(language, source, pending) {
    const starry = need('highlighter', loadHighlighter, pending);
    if (!starry) return null;
    let scope = starry.flagToScope(language);
    if (!scope) {
      const extras = need('extraGrammars', async () => {
        await starry.register(await loadExtraGrammars());
        return true;
      }, pending);
      scope = extras && starry.flagToScope(language);
    }
    if (!scope) return null;
    const tree = cached(`${scope}\n${source}`, () => starry.highlight(source, scope));
    return { scope, children: tree.children };
  }

  function math(source, display, pending) {
    const katex = need('katex', loadKatex, pending);
    if (!katex) return text(source);
    const html = cached(`math:${display}\n${source}`, () => {
      try {
        return katex.renderToString(source, { displayMode: display, output: 'mathml', strict: 'ignore', trust: false });
      } catch (error) {
        const message = String(error.message).replace(/^KaTeX parse error: /, '');
        return toHtml(el('span', { className: ['rs-error'], title: message }, [text(source)]));
      }
    });
    return { type: 'raw', value: html };
  }

  /** Inherits from the context, so counters on it stay shared. */
  const contextWith = (ctx, flag) => Object.create(ctx, { [flag]: { value: true } });

  /* ---------- decoration: runs on sanitised nodes only ---------- */

  function transform(node, ctx) {
    if (node.type === 'text') return replaceEmoji(node);
    if (node.type !== 'element') return node;
    const { tagName } = node;

    if (tagName === 'pre') return codeBlock(node, ctx);
    if (tagName === 'code') {
      if (hasClass(node, 'language-math-inline')) return math(toString(node), false, ctx.pending);
      if (hasClass(node, 'language-math-display')) return math(toString(node), true, ctx.pending);
      if (!ctx.github) node.properties.className = undefined;
      return node;
    }

    const isHeading = /^h[1-6]$/.test(tagName) && !hasClass(node, 'sr-only');
    // GitHub slugs ":rocket: Setup" as "rocket-setup", so read the text before emoji are replaced.
    const slug = isHeading && !ctx.github ? ctx.slugger.slug(toString(node)) : null;

    const inner = tagName === 'a' ? contextWith(ctx, 'link') : hasClass(node, 'task-list-item') ? contextWith(ctx, 'task') : ctx;
    node.children = node.children.flatMap((child) => transform(child, inner) ?? []);

    if (tagName === 'a') return link(node, ctx);
    if (tagName === 'img') return image(node, ctx);
    if (tagName === 'source') {
      if (node.properties.srcSet) node.properties.srcSet = resolveSrcSet(node.properties.srcSet, ctx.repo);
      return node;
    }
    if (tagName === 'picture' && !ctx.link) return imageLink(node, node.children.find((child) => child.imageUrl)?.imageUrl);
    if (tagName === 'input') {
      if (!ctx.task) return null; // Only task lists may have checkboxes.
      node.properties.className = ['task-list-item-checkbox'];
      return node;
    }
    if (tagName === 'blockquote' && !ctx.github) return alert(node);
    if (isHeading && !ctx.github) return heading(node, slug);
    return node;
  }

  function replaceEmoji(node) {
    if (!node.value.includes(':')) return node;
    const parts = [];
    let from = 0;
    for (const match of node.value.matchAll(/:([+\w-]+):/g)) {
      const value = Object.hasOwn(emoji, match[1]) ? emoji[match[1]] : null;
      if (!value) continue;
      if (match.index > from) parts.push(text(node.value.slice(from, match.index)));
      parts.push(
        value.startsWith('https:')
          ? el('img', { className: ['emoji'], src: value, alt: match[0], title: match[0], width: 20, height: 20, align: 'absmiddle' })
          : text(value),
      );
      from = match.index + match[0].length;
    }
    if (!parts.length) return node;
    if (from < node.value.length) parts.push(text(node.value.slice(from)));
    return parts;
  }

  function heading(node, slug) {
    const own = node.properties.id;
    const id = own ?? `user-content-${slug}`;
    node.properties.id = undefined;
    node.properties.className = ['heading-element'];
    const wrapper = el('div', { className: ['markdown-heading'], dir: 'auto' }, [
      node,
      el('a', { id, className: ['anchor'], ariaLabel: `Permalink: ${toString(node)}`, href: `#${slug}` }, [
        { type: 'raw', value: icon('link') },
      ]),
    ]);
    wrapper.position = node.position;
    return wrapper;
  }

  function alert(node) {
    const first = node.children.find((child) => child.type === 'element');
    const lead = isEl(first, 'p') && first.children[0];
    const match = lead?.type === 'text' && /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i.exec(lead.value);
    if (!match) return node;
    // The marker must be alone on its line, and something must follow it.
    const rest = lead.value.slice(match[0].length);
    if (!match[0].endsWith('\n') && first.children.length > 1 && !isEl(first.children[1], 'br')) return node;
    lead.value = rest;
    if (isEl(first.children[1], 'br') && !rest) first.children.splice(0, 2);
    const isEmpty = !first.children.some((child) => child.type !== 'text' || child.value.trim());
    const body = node.children.filter((child) => child !== first || !isEmpty);
    if (!body.some((child) => child.type === 'element')) return node;
    const type = match[1].toLowerCase();
    const [label, iconName] = ALERTS[type];
    const box = el('div', { className: ['markdown-alert', `markdown-alert-${type}`], dir: 'auto' }, [
      el('p', { className: ['markdown-alert-title'], dir: 'auto' }, [{ type: 'raw', value: icon(iconName) }, text(label)]),
      ...body,
    ]);
    box.position = node.position;
    return box;
  }

  function codeBlock(node, ctx) {
    const code = node.children.length === 1 && isEl(node.children[0], 'code') ? node.children[0] : null;
    const info = code?.properties.className?.find?.((name) => name.startsWith('language-'))?.slice(9) ?? node.properties.lang;
    const language = String(info ?? '').split(/[\s,{]/)[0].toLowerCase();
    const source = toString(node);
    const wrap = (className, child) => {
      const box = el('div', { className }, [
        child,
        el('button', { type: 'button', className: ['rs-copy'], ariaLabel: 'Copy code' }, [{ type: 'raw', value: icon('copy') }]),
      ]);
      box.position = node.position;
      return box;
    };

    if (language === 'mermaid') {
      return Object.assign(el('div', { className: ['rs-mermaid'] }, [el('pre', {}, [text(source)])]), { position: node.position });
    }
    if (language === 'math') {
      return Object.assign(el('p', {}, [math(source, true, ctx.pending)]), { position: node.position });
    }
    if (ctx.github) return wrap(['rs-code'], node); // Already coloured by GitHub.
    const result = language && highlight(language, source.replace(/\n$/, ''), ctx.pending);
    if (result) {
      const scope = result.scope.replace(/^source\./, 'source-').replace(/\./g, '-');
      return wrap(['highlight', `highlight-${scope}`, 'rs-code'], el('pre', {}, result.children));
    }
    if (code) code.properties.className = undefined;
    return wrap(['rs-code'], node);
  }

  function link(node, ctx) {
    const { href, relative } = resolveLink(node.properties.href, ctx.repo);
    node.properties.href = href;
    if (relative) {
      node.properties.href = '#';
      node.properties.dataRelative = true;
    } else if (href && !href.startsWith('#')) {
      node.properties.target = '_blank';
      node.properties.rel = ['nofollow', 'noopener', 'noreferrer'];
    }
    return node;
  }

  function image(node, ctx) {
    const original = node.properties.src;
    const { src, path, missing } = resolveImage(original, ctx.repo);
    node.properties.src = src;
    node.properties.dataRepoPath = path;
    if (missing) {
      ctx.missing.count++;
      node.properties.dataMissing = String(original ?? '');
    }
    node.imageUrl = src;
    return ctx.link || node.inPicture ? node : imageLink(node, src);
  }

  /** GitHub links every bare image to its source. */
  function imageLink(node, src) {
    if (!src) return node;
    return el('a', { href: src, target: '_blank', rel: ['nofollow', 'noopener', 'noreferrer'] }, [node]);
  }

  /* ---------- assembly ---------- */

  function finish(tree, options, front) {
    const ctx = {
      pending: new Set(),
      slugger: new GithubSlugger(),
      missing: { count: 0 },
      ...options,
    };
    const blocks = [];
    let inline = null;
    const flush = () => {
      if (inline?.some((node) => node.type !== 'text' || node.value.trim())) push(inline);
      inline = null;
    };
    const push = (nodes) => {
      const line = nodes.find((node) => node.position)?.position.start.line ?? null;
      for (const node of nodes) addLines(node, line, true);
      blocks.push({ line, html: toHtml(nodes, { allowDangerousHtml: true }) });
    };

    for (const source of tree.children) {
      const result = [].concat(transformTop(source, ctx) ?? []);
      for (const node of result) {
        if (node.type === 'text' || node.type === 'raw' || INLINE.has(node.tagName)) (inline ??= []).push(node);
        else if (node.type === 'element') {
          flush();
          push([node]);
        }
      }
    }
    flush();
    if (front) blocks.unshift(front);
    return { blocks, pending: ctx.pending, missingImages: ctx.missing.count };
  }

  function transformTop(node, ctx) {
    // <picture> children must stay bare; the link goes around the whole element.
    markPictures(node);
    return transform(node, ctx);
  }

  function markPictures(node) {
    if (isEl(node, 'picture')) {
      const img = node.children.find((child) => isEl(child, 'img'));
      if (img) img.inPicture = true;
    }
    node.children?.forEach(markPictures);
  }

  /** Line offsets are relative to the block, so editing above a block never changes its HTML. */
  function addLines(node, base, isRoot) {
    if (node.type !== 'element') return;
    const line = node.position?.start.line;
    if (!isRoot && base && line && line > base && MAPPED.has(node.tagName)) node.properties.dataL = line - base;
    if (node.tagName !== 'pre') for (const child of node.children) addLines(child, base, false);
  }

  return {
    /** Renders Markdown with the local engine. */
    render(source, { repo = null } = {}) {
      const { body, table } = splitFrontMatter(source);
      const mdast = parse(body);
      let tree = toHast(mdast, { allowDangerousHtml: true, clobberPrefix: '', handlers: mathToHast });
      if (hasRaw(tree)) tree = raw(tree, { file: body });
      tree = sanitize(tree, readmeSchema);
      const front = table && { line: 1, html: toHtml(table) };
      return finish(tree.type === 'root' ? tree : { children: [tree] }, { repo }, front);
    },

    /** Prepares HTML returned by GitHub's own Markdown API. */
    renderGithubHtml(html, { repo = null } = {}) {
      const parsed = raw({ type: 'root', children: [{ type: 'raw', value: html }] });
      unwrapMath(parsed);
      return finish(sanitize(parsed, githubHtmlSchema), { repo, github: true });
    },
  };

  /** GitHub leaves TeX for its own client script: <math-renderer>$x$</math-renderer>. */
  function unwrapMath(node) {
    if (isEl(node, 'math-renderer')) {
      const source = toString(node).trim();
      const display = source.startsWith('$$');
      const trim = display || source[1] === '`' ? 2 : 1;
      node.tagName = 'code';
      node.properties = { className: [`language-math-${display ? 'display' : 'inline'}`] };
      node.children = [text(source.slice(trim, -trim))];
      return;
    }
    node.children?.forEach(unwrapMath);
  }
}
