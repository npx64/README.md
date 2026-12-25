/** Just enough of GitHub to exercise sign-in, importing and committing. */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

export async function startFakeGithub() {
  const state = { branches: { main: 'c0' }, files: { main: { 'README.md': '# Remote\n\n![logo](logo.png)\n' } }, calls: [], challenge: null, pulls: [] };
  const sha = (text) => createHash('sha1').update(text).digest('hex');
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, 'http://x');
    const send = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    const data = body && JSON.parse(body);
    state.calls.push(`${request.method} ${url.pathname}`);
    if (url.pathname === '/login/oauth/authorize') {
      state.challenge = url.searchParams.get('code_challenge');
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.search = new URLSearchParams({ code: 'good', state: url.searchParams.get('state') });
      response.writeHead(302, { Location: back.href });
      return response.end();
    }
    if (url.pathname === '/login/oauth/access_token') {
      const ok = data.code === 'good' && createHash('sha256').update(data.code_verifier).digest('base64url') === state.challenge;
      return send(200, ok ? { access_token: 'gho_secret' } : { error: 'bad' });
    }
    if (request.headers.authorization !== 'Bearer gho_secret') return send(401, { message: 'Bad credentials' });
    if (url.pathname === '/user') return send(200, { login: 'nic', avatar_url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' });
    if (url.pathname === '/user/repos') return send(200, [{ full_name: 'nic/demo' }]);
    if (url.pathname === '/repos/nic/demo') return send(200, { private: false, default_branch: 'main', permissions: { push: true }, html_url: 'https://github.com/nic/demo' });
    const ref = url.searchParams.get('ref') ?? 'main';
    const file = (name) => {
      const text = state.files[ref]?.[name];
      if (text === undefined) return send(404, { message: 'Not Found' });
      send(200, { type: 'file', name, path: name, sha: sha(text), size: text.length, encoding: 'base64', content: Buffer.from(text).toString('base64'), url: `https://api.github.com/repos/nic/demo/contents/${name}?ref=${ref}`, html_url: `https://github.com/nic/demo/blob/${ref}/${name}` });
    };
    if (url.pathname === '/repos/nic/demo/readme') return file('README.md');
    const contents = /^\/repos\/nic\/demo\/contents\/(.+)$/.exec(url.pathname);
    if (contents && request.method === 'GET') return file(contents[1]);
    if (contents && request.method === 'PUT') {
      const files = (state.files[data.branch] ??= {});
      const text = files[contents[1]];
      if (text !== undefined && data.sha !== sha(text)) return send(409, { message: 'does not match' });
      files[contents[1]] = Buffer.from(data.content, 'base64').toString();
      return send(200, { content: { sha: sha(files[contents[1]]) }, commit: { html_url: 'https://github.com/nic/demo/commit/1', message: data.message } });
    }
    if (url.pathname === '/repos/nic/demo/git/ref/heads/main') return send(200, { object: { sha: 'c0' } });
    if (url.pathname === '/repos/nic/demo/git/refs') {
      const name = data.ref.replace('refs/heads/', '');
      state.files[name] = { ...state.files.main };
      return send(201, {});
    }
    if (url.pathname === '/repos/nic/demo/pulls') {
      state.pulls.push(data);
      return send(201, { html_url: 'https://github.com/nic/demo/pull/7', number: 7 });
    }
    if (url.pathname === '/markdown') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      return response.end('<p>from github</p>');
    }
    send(404, { message: 'Not Found' });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
