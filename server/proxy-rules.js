/**
 * The only GitHub endpoints the signed-in proxy will forward. Everything else is
 * refused, so a stolen session cookie or a bug in the page can't delete a
 * repository, read secrets, or write anything but Markdown.
 */
const REPO = String.raw`/repos/[\w.-]+/[\w.-]+`;
const rule = (method, path) => ({ method, pattern: new RegExp(`^${path}$`) });

const RULES = [
  rule('GET', '/user/repos'),
  rule('GET', REPO),
  rule('GET', `${REPO}/readme(?:/.+)?`),
  rule('GET', `${REPO}/contents/.+`),
  rule('GET', `${REPO}/git/ref/heads/.+`),
  rule('PUT', String.raw`${REPO}/contents/.+\.(?:md|markdown|mdown|mkdn?)`),
  rule('POST', `${REPO}/git/refs`),
  rule('POST', `${REPO}/pulls`),
  rule('POST', '/markdown'),
];

export function isAllowed(method, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.split(/[/\\]/).some((part) => part === '..' || part === '.')) return false;
  return RULES.some((item) => item.method === method && item.pattern.test(decoded.replace(/\.\w+$/, (ext) => ext.toLowerCase())));
}
