import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { headerPolicy } from './csp.js';
import { createSealer, readCookie } from './session.js';
import { isAllowed } from './proxy-rules.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY = 8 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Reads the build once. Requests are map lookups, so no path can escape the folder. */
function loadStatic(root) {
  const files = new Map();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    const body = readFileSync(path);
    const url = '/' + relative(root, path).split(sep).join('/');
    files.set(url, {
      body,
      type: TYPES[extname(path)] ?? 'application/octet-stream',
      etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
      immutable: url.startsWith('/assets/'),
      gzip: null,
    });
  }
  return files;
}

export function createApp({
  root,
  baseUrl,
  clientId,
  clientSecret,
  sessionSecret,
  scope = 'public_repo',
  githubUrl = 'https://github.com',
  apiUrl = 'https://api.github.com',
}) {
  const files = loadStatic(root);
  const origin = new URL(baseUrl).origin;
  const secure = origin.startsWith('https:');
  const configured = Boolean(clientId && clientSecret);
  const sealer = createSealer(sessionSecret);
  const SESSION = `${secure ? '__Host-' : ''}rs_session`;
  const FLOW = `${secure ? '__Host-' : ''}rs_oauth`;

  const cookie = (name, value, maxAge) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  const session = (request) => {
    const sealed = readCookie(request, SESSION);
    return sealed ? sealer.open(sealed) : null;
  };

  const json = (response, status, body, headers = {}) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    response.end(JSON.stringify(body));
  };
  const redirect = (response, location, cookies = []) => {
    response.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
    response.end();
  };

  /** Cross-site pages can't send a custom header without a preflight we never approve. */
  function assertSameOrigin(request) {
    if (request.headers['x-read-me'] !== '1' || (request.headers.origin && request.headers.origin !== origin)) {
      throw new HttpError(403, 'Cross-site request refused.');
    }
  }

  async function readBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'That file is too large to send.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  function login(response) {
    if (!configured) throw new HttpError(501, 'GitHub sign-in is not configured on this server.');
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const url = new URL('/login/oauth/authorize', githubUrl);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${origin}/api/auth/callback`,
      scope,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    redirect(response, url.href, [cookie(FLOW, sealer.seal({ state, verifier }, 600), 600)]);
  }

  async function callback(request, response, url) {
    const clear = cookie(FLOW, '', 0);
    const fail = (reason) => redirect(response, `/?signin=${reason}`, [clear]);
    if (url.searchParams.get('error')) return fail('cancelled');
    const sealed = readCookie(request, FLOW);
    const flow = sealed && sealer.open(sealed);
    const given = Buffer.from(url.searchParams.get('state') ?? '');
    const expected = Buffer.from(flow?.state ?? '');
    if (!flow || given.length !== expected.length || !timingSafeEqual(given, expected)) return fail('expired');
    try {
      const exchange = await fetch(new URL('/login/oauth/access_token', githubUrl), {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code: url.searchParams.get('code'),
          redirect_uri: `${origin}/api/auth/callback`,
          code_verifier: flow.verifier,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const { access_token: token } = await exchange.json();
      if (!token) return fail('failed');
      const me = await fetch(`${apiUrl}/user`, { headers: githubHeaders(token), signal: AbortSignal.timeout(15000) });
      if (!me.ok) return fail('failed');
      const { login: name, avatar_url: avatar } = await me.json();
      const value = sealer.seal({ token, user: { login: name, avatar } }, SESSION_SECONDS);
      redirect(response, '/', [clear, cookie(SESSION, value, SESSION_SECONDS)]);
    } catch (error) {
      console.error('Sign-in failed:', error.message);
      fail('failed');
    }
  }

  const githubHeaders = (token) => ({
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'read.me',
  });

  async function logout(request, response) {
    assertSameOrigin(request);
    const current = session(request);
    if (current) {
      // Best effort: revoke the token, not just the cookie.
      fetch(`${apiUrl}/applications/${clientId}/token`, {
        method: 'DELETE',
        headers: {
          ...githubHeaders(''),
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ access_token: current.token }),
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    }
    json(response, 200, { ok: true }, { 'Set-Cookie': cookie(SESSION, '', 0) });
  }

  async function proxy(request, response, url) {
    assertSameOrigin(request);
    const current = session(request);
    if (!current) throw new HttpError(401, 'Sign in to GitHub again.');
    const path = url.pathname.slice('/api/gh'.length);
    if (!isAllowed(request.method, path)) throw new HttpError(403, 'That GitHub endpoint is not available here.');
    const headers = githubHeaders(current.token);
    if (/^application\/vnd\.github\.raw/.test(request.headers.accept ?? '')) headers.Accept = 'application/vnd.github.raw+json';
    const init = { method: request.method, headers, signal: AbortSignal.timeout(30000) };
    if (request.method !== 'GET') {
      init.body = await readBody(request);
      headers['Content-Type'] = 'application/json';
    }
    let upstream;
    try {
      upstream = await fetch(apiUrl + path + url.search, init);
    } catch {
      throw new HttpError(502, 'GitHub could not be reached.');
    }
    const out = {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'no-store',
      // Repository files are data here. Never let one run as a page on this origin.
      'Content-Disposition': 'attachment',
    };
    const remaining = upstream.headers.get('x-ratelimit-remaining');
    if (remaining) out['X-RateLimit-Remaining'] = remaining;
    if (upstream.status === 401) out['Set-Cookie'] = cookie(SESSION, '', 0);
    response.writeHead(upstream.status, out);
    response.end(Buffer.from(await upstream.arrayBuffer()));
  }

  function serveStatic(request, response, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    const file = files.get(url.pathname === '/' ? '/index.html' : url.pathname);
    if (!file) throw new HttpError(404, 'Not found.');
    const headers = {
      'Content-Type': file.type,
      'Cache-Control': file.immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: file.etag,
      Vary: 'Accept-Encoding',
    };
    if (request.headers['if-none-match'] === file.etag) {
      response.writeHead(304, headers);
      return response.end();
    }
    let { body } = file;
    if (body.length > 1024 && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '')) {
      body = file.gzip ??= gzipSync(file.body);
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = body.length;
    response.writeHead(200, headers);
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  return createServer(async (request, response) => {
    response.setHeader('Content-Security-Policy', headerPolicy);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    try {
      const url = new URL(request.url, origin);
      const route = `${request.method} ${url.pathname}`;
      if (route === 'GET /api/session') json(response, 200, { configured, user: session(request)?.user ?? null });
      else if (route === 'GET /api/auth/login') login(response);
      else if (route === 'GET /api/auth/callback') await callback(request, response, url);
      else if (route === 'POST /api/auth/logout') await logout(request, response);
      else if (url.pathname.startsWith('/api/gh/')) await proxy(request, response, url);
      else if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found.');
      else serveStatic(request, response, url);
    } catch (error) {
      if (response.headersSent) return response.destroy();
      if (!(error instanceof HttpError)) console.error(error);
      json(response, error.status ?? 500, { message: error.status ? error.message : 'Something went wrong on the server.' });
    }
  });
}
