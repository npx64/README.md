/**
 * Owns the rendered README. Blocks arrive as HTML that the worker has already
 * sanitised; only the ones that changed are swapped, so images don't reload,
 * open <details> stay open and the scroll position holds while typing.
 */
const LARGE = 400;

export function createPreview({ article, scroller, marker, loadPrivateImage, onRelativeLink, onJump }) {
  let blocks = []; // { html, line, nodes }
  let anchors = null;
  let anchorsTotal = 0;
  let theme = document.documentElement.dataset.theme;
  const template = document.createElement('template');
  const diagrams = new Map();
  const privateImages = new Map();
  let mermaid = null;
  let diagramQueue = Promise.resolve();

  function build(block) {
    template.innerHTML = block.html;
    const nodes = [...template.content.childNodes];
    for (const node of nodes) if (node.nodeType === 1) enhance(node);
    return { ...block, nodes };
  }

  function update(next) {
    let start = 0;
    while (start < blocks.length && start < next.length && blocks[start].html === next[start].html) start++;
    let end = 0;
    while (
      end < blocks.length - start && end < next.length - start &&
      blocks[blocks.length - 1 - end].html === next[next.length - 1 - end].html
    ) end++;

    const removed = blocks.slice(start, blocks.length - end);
    const added = next.slice(start, next.length - end).map(build);
    if (removed.length === 1 && added.length === 1) keepDetails(removed[0], added[0]);

    const after = blocks.slice(blocks.length - end).find((block) => block.nodes.length)?.nodes[0] ?? null;
    const fragment = document.createDocumentFragment();
    for (const block of added) fragment.append(...block.nodes);
    for (const block of removed) for (const node of block.nodes) node.remove();
    article.insertBefore(fragment, after);

    blocks = next.map((block, index) => {
      if (index < start) return { ...blocks[index], line: block.line };
      if (index >= next.length - end) return { ...blocks[blocks.length - (next.length - index)], line: block.line };
      return added[index - start];
    });
    article.classList.toggle('is-large', blocks.length > LARGE);
    anchors = null;
  }

  const elements = (block, selector) =>
    block.nodes.flatMap((node) => (node.nodeType === 1 ? [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)] : []));

  function keepDetails(before, after) {
    const old = elements(before, 'details');
    const fresh = elements(after, 'details');
    if (old.length === fresh.length) fresh.forEach((node, index) => (node.open = old[index].open));
  }

  /* ---------- things HTML alone can't express ---------- */

  function all(root, selector) {
    return [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  }

  function enhance(root) {
    for (const source of all(root, 'source[media*="prefers-color-scheme"]')) source.dataset.media = source.media;
    applyPictureTheme(root);
    for (const image of all(root, 'img')) {
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      if (image.dataset.repoPath) showPrivateImage(image);
      if (image.dataset.missing !== undefined) image.title ||= `Relative image: ${image.dataset.missing}`;
    }
    for (const node of all(root, '.rs-mermaid')) queueDiagram(node);
  }

  /** <picture> follows the app's theme, not the operating system's. */
  function applyPictureTheme(root) {
    for (const source of all(root, 'source[data-media]')) {
      source.media = source.dataset.media.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_, wanted) =>
        wanted.toLowerCase() === theme ? '(min-width: 0px)' : '(max-width: 0px)',
      );
    }
  }

  async function showPrivateImage(image) {
    const path = image.dataset.repoPath;
    if (!privateImages.has(path)) privateImages.set(path, loadPrivateImage(path).catch(() => null));
    const url = await privateImages.get(path);
    if (url) image.src = url;
  }

  function queueDiagram(node) {
    node.dataset.source ??= node.textContent;
    diagramQueue = diagramQueue.then(() => drawDiagram(node)).catch(() => {});
  }

  async function drawDiagram(node) {
    if (!node.isConnected) return;
    const { source } = node.dataset;
    const key = `${theme}\n${source}`;
    if (!diagrams.has(key)) {
      mermaid ??= (await import('mermaid')).default;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'dark' ? 'dark' : 'default', suppressErrorRendering: true });
      try {
        const { svg } = await mermaid.render(`rs-diagram-${diagrams.size}`, source);
        diagrams.set(key, { svg });
      } catch (error) {
        diagrams.set(key, { error: String(error?.message ?? error) });
      }
      if (diagrams.size > 100) diagrams.delete(diagrams.keys().next().value);
    }
    const { svg, error } = diagrams.get(key);
    if (svg) node.innerHTML = svg;
    else {
      const note = document.createElement('p');
      note.textContent = 'Unable to render rich display';
      const detail = document.createElement('pre');
      detail.textContent = error;
      node.replaceChildren(note, detail);
    }
    node.classList.toggle('is-error', !svg);
    anchors = null;
  }

  /* ---------- scroll mapping ---------- */

  function anchorList() {
    if (anchors) return anchors;
    anchors = [];
    for (const { line, nodes } of blocks) {
      const root = nodes.find((node) => node.nodeType === 1);
      if (line == null || !root) continue;
      anchors.push({ line, node: root });
      for (const node of nodes) {
        if (node.nodeType !== 1) continue;
        for (const child of node.querySelectorAll('[data-l]')) anchors.push({ line: line + Number(child.dataset.l), node: child });
      }
    }
    // Content inside closed <details> has no position.
    anchors = anchors.filter(({ node }) => node.getClientRects().length);
    let last = 0;
    anchors = anchors.filter(({ line }) => line > last && (last = line));
    return anchors;
  }

  const top = (node) => node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

  /** Last index whose value is ≤ target. */
  function floor(list, target, value) {
    let low = 0;
    let high = list.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (value(list[middle]) <= target) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  function offsetOf(line) {
    const list = anchorList();
    if (!list.length) return null;
    if (line < list[0].line) return 0;
    const index = floor(list, line, (item) => item.line);
    const here = list[index];
    const next = list[index + 1];
    const from = top(here.node);
    const to = next ? top(next.node) : from + here.node.getBoundingClientRect().height;
    const until = next ? next.line : Math.max(here.line + 1, anchorsTotal + 1);
    return from + (to - from) * Math.min(1, (line - here.line) / (until - here.line));
  }

  function lineAt(offset) {
    const list = anchorList();
    if (!list.length) return null;
    const index = floor(list, offset, (item) => top(item.node));
    const here = list[index];
    const next = list[index + 1];
    const from = top(here.node);
    if (offset < from) return 1;
    const to = next ? top(next.node) : from + here.node.getBoundingClientRect().height;
    const until = next ? next.line : anchorsTotal + 1;
    return here.line + (until - here.line) * (to > from ? Math.min(1, (offset - from) / (to - from)) : 0);
  }

  function mark(line) {
    const block = blocks.findLast((item) => item.line != null && item.line <= line);
    const rects = block?.nodes.filter((node) => node.nodeType === 1).map((node) => node.getBoundingClientRect()).filter((rect) => rect.height);
    if (!rects?.length) {
      marker.style.opacity = 0;
      return;
    }
    const base = scroller.getBoundingClientRect();
    const start = Math.min(...rects.map((rect) => rect.top));
    const height = Math.max(...rects.map((rect) => rect.bottom)) - start;
    marker.style.opacity = 1;
    marker.style.height = `${height}px`;
    marker.style.transform = `translate(${article.parentElement.getBoundingClientRect().left - base.left + scroller.scrollLeft}px, ${start - base.top + scroller.scrollTop}px)`;
  }

  /* ---------- interaction ---------- */

  article.addEventListener('click', async (event) => {
    const copy = event.target.closest('.rs-copy');
    if (copy) {
      try {
        await navigator.clipboard.writeText(copy.parentElement.querySelector('pre').textContent);
        copy.classList.add('is-done');
        setTimeout(() => copy.classList.remove('is-done'), 1500);
      } catch {
        getSelection().selectAllChildren(copy.parentElement.querySelector('pre'));
      }
      return;
    }
    const link = event.target.closest('a');
    if (!link || !article.contains(link)) return;
    if (link.dataset.relative !== undefined) {
      event.preventDefault();
      onRelativeLink();
      return;
    }
    const href = link.getAttribute('href');
    if (href?.startsWith('#')) {
      event.preventDefault();
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch { /* keep the raw value */ }
      const find = (name) => name && article.querySelector(`[id="${CSS.escape(name)}"], [name="${CSS.escape(name)}"]`);
      const target = find(`user-content-${id}`) ?? find(id) ?? find(`user-content-${id.toLowerCase()}`);
      if (!target) return;
      for (let parent = target.parentElement; parent !== article && parent; parent = parent.parentElement) if (parent.tagName === 'DETAILS') parent.open = true;
      target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  });

  article.addEventListener('dblclick', (event) => {
    if (event.target.closest('a, button, summary')) return;
    const nested = event.target.closest('[data-l]');
    const block = blocks.find(({ nodes }) => nodes.some((node) => node.contains(event.target)));
    if (block?.line != null) onJump(block.line + Number(nested?.dataset.l ?? 0));
  });

  article.addEventListener('toggle', () => (anchors = null), true);

  return {
    update(next, totalLines) {
      anchorsTotal = totalLines;
      update(next);
    },
    setTheme(value) {
      theme = value;
      applyPictureTheme(article);
      for (const node of article.querySelectorAll('.rs-mermaid')) queueDiagram(node);
    },
    /** Forget private files when the document changes repository. */
    reset() {
      for (const pending of privateImages.values()) pending.then((url) => url && URL.revokeObjectURL(url));
      privateImages.clear();
    },
    invalidate: () => (anchors = null),
    offsetOf,
    lineAt,
    mark,
  };
}
