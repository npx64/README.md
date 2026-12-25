import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { isAllowed } from '../server/proxy-rules.js';
import { startFakeGithub } from './fake-github.js';

let github, server, base, cookie;
const own = { 'X-Read-Me': '1' };
const cookies = (response) => response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

before(async () => {
  github = await startFakeGithub();
  const root = mkdtempSync(join(tmpdir(), 'rs-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html>hi');
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'assets/a.js'), 'x'.repeat(5000));
  const port = 41799;
  base = `http://localhost:${port}`;
  server = createApp({ root, baseUrl: base, clientId: 'id', clientSecret: 'client-secret', sessionSecret: 's', githubUrl: github.url, apiUrl: github.url });
  await new Promise((done) => server.listen(port, done));
});
after(() => { server.close(); github.close(); });

test('serves the build with security headers and nothing outside it', async () => {
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.match((await fetch(`${base}/assets/a.js`)).headers.get('cache-control'), /immutable/);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(base, { headers: { 'If-None-Match': page.headers.get('etag') } })).status, 304);
});

test('signs in with state and PKCE, keeping the token out of reach', async () => {
  const login = await fetch(`${base}/api/auth/login`, { redirect: 'manual' });
  const flow = cookies(login);
  const authorize = await fetch(login.headers.get('location'), { redirect: 'manual' });
  const callback = authorize.headers.get('location');

  const forged = await fetch(callback.replace(/state=[^&]+/, 'state=nope'), { redirect: 'manual', headers: { cookie: flow } });
  assert.equal(forged.headers.get('location'), '/?signin=expired');
  assert.equal((await fetch(callback, { redirect: 'manual' })).headers.get('location'), '/?signin=expired');

  const done = await fetch(callback, { redirect: 'manual', headers: { cookie: flow } });
  assert.equal(done.headers.get('location'), '/');
  const set = done.headers.getSetCookie().find((c) => c.startsWith('rs_session='));
  assert.match(set, /HttpOnly; SameSite=Lax/);
  assert.ok(!set.includes('gho_secret'));
  cookie = set.split(';')[0];

  const session = await (await fetch(`${base}/api/session`, { headers: { cookie } })).text();
  assert.match(session, /"login":"nic"/);
  assert.doesNotMatch(session, /gho_|client-secret/);
  assert.match(await (await fetch(`${base}/api/session`, { headers: { cookie: cookie.slice(0, -4) + 'AAAA' } })).text(), /"user":null/);
});

test('the proxy needs a session, our header and our origin', async () => {
  const url = `${base}/api/gh/repos/nic/demo/readme`;
  assert.equal((await fetch(url, { headers: own })).status, 401);
  assert.equal((await fetch(url, { headers: { cookie } })).status, 403);
  assert.equal((await fetch(url, { headers: { ...own, cookie, origin: 'https://evil.example' } })).status, 403);
  const ok = await fetch(url, { headers: { ...own, cookie } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).path, 'README.md');
  assert.equal((await fetch(`${base}/api/gh/repos/nic/demo`, { method: 'DELETE', headers: { ...own, cookie } })).status, 403);
});

test('only the needed endpoints are allowed', () => {
  const yes = [['GET', '/repos/a/b'], ['GET', '/repos/a/b/readme/docs'], ['PUT', '/repos/a/b/contents/docs/README.md'], ['PUT', '/repos/a/b/contents/README.MD'], ['POST', '/repos/a/b/pulls']];
  const no = [['DELETE', '/repos/a/b'], ['PATCH', '/repos/a/b'], ['PUT', '/repos/a/b/contents/.github/workflows/x.yml'], ['GET', '/repos/a/b/actions/secrets'], ['GET', '/user/keys'], ['PUT', '/repos/a/b/contents/../../../user/x.md'], ['PUT', '/repos/a/b/contents/..%2f..%2fx.md'], ['GET', '/repos/a/b/contents/%'], ['POST', '/repos/a/b/pulls/1/merge']];
  for (const [method, path] of yes) assert.ok(isAllowed(method, path), path);
  for (const [method, path] of no) assert.ok(!isAllowed(method, path), path);
});

test('signing out needs our header and clears the cookie', async () => {
  assert.equal((await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie } })).status, 403);
  const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { ...own, cookie } });
  assert.match(out.headers.getSetCookie()[0], /rs_session=; .*Max-Age=0/);
});
