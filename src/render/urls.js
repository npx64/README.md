/**
 * Resolves README-relative URLs the way github.com does.
 * `repo` is { owner, repo, ref, dir, private } or null for a loose file.
 */
const ABSOLUTE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const enc = (s) => s.split('/').map(encodeURIComponent).join('/');

export const isAbsolute = (url) => ABSOLUTE.test(url);

function resolve(url, repo, kind) {
  const root = `/${repo.owner}/${repo.repo}/${kind}/${enc(repo.ref)}/`;
  const base = `https://github.com${root}${repo.dir ? enc(repo.dir) + '/' : ''}`;
  // A leading slash means "repository root", not "github.com root".
  return { root, url: new URL(url.startsWith('/') ? `.${url}` : url, url.startsWith('/') ? `https://github.com${root}` : base) };
}

export function resolveLink(href, repo) {
  if (!href || href.startsWith('#')) return { href };
  if (href.startsWith('//')) return { href: 'https:' + href };
  if (isAbsolute(href)) return { href };
  if (!repo) return { relative: true };
  try {
    return { href: resolve(href, repo, 'blob').url.href };
  } catch {
    return { relative: true };
  }
}

/** Returns { src }, { path } for a private repository file, or { missing: true }. */
export function resolveImage(src, repo) {
  if (!src) return { missing: true };
  if (src.startsWith('//')) return { src: 'https:' + src };
  if (isAbsolute(src)) {
    if (!/^https?:/i.test(src)) return { missing: true };
    // GitHub serves the raw file when an image points at its blob page.
    return { src: src.replace(/^https?:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\/([^?#]+)(\?[^#]*)?/i, 'https://raw.githubusercontent.com/$1/$2') };
  }
  if (!repo) return { missing: true };
  try {
    const { root, url } = resolve(src, repo, 'raw');
    if (!url.pathname.startsWith(root)) return { src: url.href };
    const path = url.pathname.slice(root.length);
    if (repo.private) return { path: decodeURIComponent(path) };
    return { src: `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${enc(repo.ref)}/${path}${url.hash}` };
  } catch {
    return { missing: true };
  }
}

export function resolveSrcSet(value, repo) {
  return String(value)
    .split(/,\s+/)
    .map((part) => {
      const [url, ...descriptor] = part.trim().split(/\s+/);
      const { src } = resolveImage(url, repo);
      return src && [src, ...descriptor].join(' ');
    })
    .filter(Boolean)
    .join(', ');
}
