/** GitHub client. Signed in, calls go through our server; otherwise straight to the public API. */
import { bytesToBase64, base64ToBytes } from './files.js';

const MARKDOWN = /\.(?:md|markdown|mdown|mkdn?)$/i;
let signedIn = false;
let onSignedOut = () => {};

export class GitHubError extends Error {
  constructor(message, status, detail = '') {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const path = (value) => value.split('/').map(encodeURIComponent).join('/');

async function call(url, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
  let response;
  try {
    response = await fetch((signedIn ? './api/gh' : 'https://api.github.com') + url, {
      method,
      headers: {
        Accept: accept,
        ...(body && { 'Content-Type': 'application/json' }),
        ...(signedIn && { 'X-Read-Me': '1' }),
      },
      body: body && JSON.stringify(body),
      credentials: signedIn ? 'same-origin' : 'omit',
      cache: 'no-store',
    });
  } catch {
    throw new GitHubError("Couldn't reach GitHub. Check your connection and try again.", 0);
  }
  if (response.ok) return response;
  const detail = await response.json().then((data) => [data.message, ...(data.errors ?? []).map((e) => e.message ?? e)].filter(Boolean).join(' '), () => '');
  if (response.status === 401 && signedIn) {
    signedIn = false;
    onSignedOut();
    throw new GitHubError('Your GitHub session ended. Sign in again to continue.', 401, detail);
  }
  if (response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail)))) {
    throw new GitHubError(
      signedIn ? "GitHub's rate limit was reached. Try again in a few minutes." : "GitHub allows 60 anonymous requests an hour, and they're used up. Try later, or sign in.",
      429, detail,
    );
  }
  throw new GitHubError(detail || `GitHub answered with an error (${response.status}).`, response.status, detail);
}

const getJson = async (url, options) => (await call(url, options)).json();

/* ---------- session ---------- */

export async function loadSession(handler) {
  onSignedOut = handler;
  try {
    const response = await fetch('./api/session', { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return { configured: false, user: null };
    const session = await response.json();
    signedIn = Boolean(session.user);
    return session;
  } catch {
    return { configured: false, user: null }; // Hosted as static files, without the server.
  }
}

export async function signOut() {
  await fetch('./api/auth/logout', { method: 'POST', headers: { 'X-Read-Me': '1' } });
  signedIn = false;
}

export const listRepos = () => getJson('/user/repos?sort=pushed&per_page=50&affiliation=owner,collaborator,organization_member');

/* ---------- importing ---------- */

/** Understands page, file, raw and SSH URLs, plus plain owner/repo. Returns null if it isn't one. */
export function parseRepoUrl(input) {
  let value = input.trim().replace(/^git@github\.com:/i, 'github.com/').replace(/^ssh:\/\/git@/i, '');
  if (/^[\w.-]+\/[\w.-]+$/.test(value) && !/^(?:www\.)?github\.com\//i.test(value)) value = `github.com/${value}`;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let parts;
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const valid = (part) => /^[\w.-]+$/.test(part ?? '') && part !== '.' && part !== '..';
  if (!valid(parts[0]) || !valid(parts[1])) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!repo) return null;
  const strip = (rest) => (rest[0] === 'refs' && rest[1] === 'heads' ? rest.slice(2) : rest);
  if (host === 'raw.githubusercontent.com') return parts.length > 3 ? { owner, repo, kind: 'blob', rest: strip(parts.slice(2)) } : null;
  if (host !== 'github.com') return null;
  if (/^(?:blob|raw|edit|blame)$/.test(parts[2]) && parts.length > 4) return { owner, repo, kind: 'blob', rest: strip(parts.slice(3)) };
  if (parts[2] === 'tree' && parts.length > 3) return { owner, repo, kind: 'tree', rest: strip(parts.slice(3)) };
  return { owner, repo, kind: 'root', rest: [] };
}

/** "feature/x/README.md" may be branch "feature" or "feature/x", so try each split. */
function* splits(rest, minPath) {
  for (let i = 1; i <= Math.min(rest.length - minPath, 5); i++) yield [rest.slice(0, i).join('/'), rest.slice(i).join('/')];
}

async function findFile({ owner, repo, kind, rest }) {
  const base = `/repos/${path(owner)}/${path(repo)}`;
  if (kind === 'root') return getJson(`${base}/readme`);
  let failure;
  for (const [ref, restPath] of splits(rest, kind === 'blob' ? 1 : 0)) {
    const endpoint = kind === 'blob' ? `contents/${path(restPath)}` : `readme${restPath ? `/${path(restPath)}` : ''}`;
    try {
      return await getJson(`${base}/${endpoint}?ref=${encodeURIComponent(ref)}`);
    } catch (error) {
      if (error.status !== 404) throw error;
      failure = error;
    }
  }
  throw failure;
}

const directory = (filePath) => filePath.split('/').slice(0, -1).join('/');

/** Returns { bytes, source } where `source` remembers where the file lives. */
export async function importReadme(input, { metadataOnly = false } = {}) {
  const target = parseRepoUrl(input);
  if (!target) throw new GitHubError("That doesn't look like a GitHub repository. Try github.com/owner/repo.", 400);
  const { owner, repo } = target;
  let file;
  try {
    file = await findFile(target);
  } catch (error) {
    if (error.status === 429 && !signedIn && target.kind === 'root' && !metadataOnly) {
      const fallback = await importWithoutApi(owner, repo);
      if (fallback) return fallback;
    }
    if (error.status === 404) {
      if (metadataOnly && target.kind === 'root') return { source: await describeRepo(owner, repo) };
      throw new GitHubError(
        `Nothing found at ${owner}/${repo}. It may be private, misspelled, or have no README.${signedIn ? '' : ' Private repositories need you to sign in.'}`,
        404,
      );
    }
    throw error;
  }
  if (Array.isArray(file)) throw new GitHubError('That link points to a folder. Link to a Markdown file instead.', 400);
  if (file.type && file.type !== 'file') throw new GitHubError("That link isn't a regular file.", 400);
  if (!MARKDOWN.test(file.name)) throw new GitHubError(`${file.name} isn't Markdown, so it can't be previewed here.`, 415);

  const ref = new URL(file.url).searchParams.get('ref') ?? 'HEAD';
  const source = {
    owner, repo, ref, path: file.path, dir: directory(file.path), sha: file.sha, url: file.html_url, private: false, canPush: false,
  };
  if (signedIn) Object.assign(source, await permissions(owner, repo));
  if (metadataOnly) return { source };

  // Files over 1 MB come back without content and need a second, raw request.
  const bytes = file.encoding === 'base64' && (file.content || !file.size)
    ? base64ToBytes(file.content)
    : new Uint8Array(await (await call(`/repos/${path(owner)}/${path(repo)}/contents/${path(file.path)}?ref=${encodeURIComponent(ref)}`, { accept: 'application/vnd.github.raw+json' })).arrayBuffer());
  return { bytes, source };
}

async function permissions(owner, repo) {
  const info = await getJson(`/repos/${path(owner)}/${path(repo)}`);
  return { private: info.private, canPush: Boolean(info.permissions?.push) && !info.archived };
}

/** A repository without a README can still be linked, so the first one can be committed. */
async function describeRepo(owner, repo) {
  const info = await getJson(`/repos/${path(owner)}/${path(repo)}`);
  return {
    owner, repo, ref: info.default_branch, path: 'README.md', dir: '', sha: null, url: info.html_url,
    private: info.private, canPush: Boolean(info.permissions?.push) && !info.archived,
  };
}

/** raw.githubusercontent.com isn't covered by the API's hourly limit. */
async function importWithoutApi(owner, repo) {
  for (const name of ['README.md', 'readme.md', 'Readme.md', '.github/README.md', 'docs/README.md']) {
    try {
      const response = await fetch(`https://raw.githubusercontent.com/${path(owner)}/${path(repo)}/HEAD/${name}`, { credentials: 'omit' });
      if (!response.ok) continue;
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        source: { owner, repo, ref: 'HEAD', path: name, dir: directory(name), sha: null, url: `https://github.com/${owner}/${repo}`, private: false, canPush: false },
      };
    } catch {
      return null;
    }
  }
  return null;
}

export async function loadPrivateImage(source, filePath) {
  const response = await call(
    `/repos/${path(source.owner)}/${path(source.repo)}/contents/${path(filePath)}?ref=${encodeURIComponent(source.ref)}`,
    { accept: 'application/vnd.github.raw+json' },
  );
  const type = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[filePath.split('.').pop().toLowerCase()];
  return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: type ?? 'application/octet-stream' }));
}

/** GitHub's own renderer, for a final check. */
export async function renderOnGitHub(text) {
  return (await call('/markdown', { method: 'POST', body: { text, mode: 'markdown' } })).text();
}

/* ---------- committing ---------- */

/**
 * Commits the file. With `branch`, it goes to a new branch and a pull request
 * is opened. Throws a GitHubError with `conflict` set when GitHub has newer content.
 */
export async function commitFile(source, { bytes, message, branch, overwrite }) {
  const base = `/repos/${path(source.owner)}/${path(source.repo)}`;
  const file = `${base}/contents/${path(source.path)}`;
  const current = async () => {
    try {
      return (await getJson(`${file}?ref=${encodeURIComponent(source.ref)}`)).sha;
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  };

  const remote = await current();
  if (remote !== source.sha && !overwrite) {
    throw Object.assign(new GitHubError(`${source.path} changed on GitHub after you opened it.`, 409), { conflict: true });
  }
  if (branch) {
    const head = await getJson(`${base}/git/ref/heads/${path(source.ref)}`);
    try {
      await call(`${base}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: head.object.sha } });
    } catch (error) {
      if (error.status === 422) throw new GitHubError(`GitHub wouldn't create the branch "${branch}": ${error.detail}`, 422);
      throw error;
    }
  }
  let result;
  try {
    result = await getJson(file, {
      method: 'PUT',
      body: { message, content: bytesToBase64(bytes), branch: branch ?? source.ref, ...(remote && { sha: remote }) },
    });
  } catch (error) {
    if (error.status === 404 || (error.status === 403 && !error.detail)) {
      throw new GitHubError(`You can't write to ${source.owner}/${source.repo} with this sign-in.`, error.status);
    }
    if (/protected|rule violation|pull request/i.test(error.detail)) {
      throw new GitHubError(`${source.ref} is protected. Choose "Create a branch and open a pull request" instead.`, error.status);
    }
    if (error.status === 409) throw Object.assign(new GitHubError(`${source.path} changed on GitHub while you were committing.`, 409), { conflict: true });
    throw error;
  }
  if (!branch) return { sha: result.content.sha, url: result.commit.html_url, ref: source.ref };
  const [title, ...rest] = message.split('\n');
  try {
    const pull = await getJson(`${base}/pulls`, { method: 'POST', body: { title, body: rest.join('\n').trim(), head: branch, base: source.ref } });
    return { sha: result.content.sha, url: pull.html_url, number: pull.number, ref: branch };
  } catch {
    // The commit is safe on its branch; only the pull request is missing.
    return { sha: result.content.sha, ref: branch, url: `https://github.com/${source.owner}/${source.repo}/compare/${path(source.ref)}...${path(branch)}?expand=1`, pullFailed: true };
  }
}
