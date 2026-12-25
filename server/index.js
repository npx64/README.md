import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const path = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
if (existsSync(path('.env'))) process.loadEnvFile(path('.env'));
if (!existsSync(path('dist/index.html'))) {
  console.error('No build found. Run "npm install" and "npm run build" first.');
  process.exit(1);
}

const { PORT = '4173', HOST = '127.0.0.1', BASE_URL, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_SCOPE, SESSION_SECRET } = process.env;
const baseUrl = BASE_URL || `http://localhost:${PORT}`;
if (GITHUB_CLIENT_ID && !SESSION_SECRET) console.warn('SESSION_SECRET is not set: everyone is signed out when the server restarts.');

const server = createApp({
  root: path('dist'),
  baseUrl,
  clientId: GITHUB_CLIENT_ID,
  clientSecret: GITHUB_CLIENT_SECRET,
  scope: GITHUB_SCOPE || undefined,
  sessionSecret: SESSION_SECRET || randomBytes(32).toString('hex'),
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set PORT to another number.` : error.message);
  process.exit(1);
});
server.listen(Number(PORT), HOST, () => {
  console.log(`read.me is running at ${baseUrl}`);
  if (!GITHUB_CLIENT_ID) console.log('GitHub sign-in is off. See "Committing to GitHub" in README.md to turn it on.');
});
