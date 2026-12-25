# READMEH

Preview .md files with GitHub's style.

## Running it

Requires [Node.js](https://nodejs.org) 20.19 or later, or 22.12 or later.

- **Windows:** double-click `start.cmd`. The first run also installs what it needs.
- **Anywhere:** run `npm install` once, then `npm start`, and open <http://localhost:4173>

## Committing to GitHub

Optional. Importing public README's, editing and downloading work without it.

1. On GitHub: **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set the homepage to `http://localhost:4173` and the callback URL to `http://localhost:4173/api/auth/callback`.
3. Copy `.env.example` to `.env`, then fill in the client ID, the client secret and a long random `SESSION_SECRET`.
4. Restart, then choose **Sign in to commit**.

The default scope, `public_repo`, covers public repositories. Set `GITHUB_SCOPE=repo` to include private ones.

## Shortcuts

| Keys | Action |
| :-- | :-- |
| <kbd>Ctrl</kbd> <kbd>S</kbd> | Download the file |
| <kbd>Ctrl</kbd> <kbd>O</kbd> | Open a file |
| <kbd>Ctrl</kbd> <kbd>B</kbd> / <kbd>I</kbd> / <kbd>E</kbd> / <kbd>K</kbd> | Bold, italic, code, link |
| <kbd>Ctrl</kbd> <kbd>F</kbd> | Find and replace |
| Double-click the preview | Jump to that line in the editor |

Add `?repo=owner/name` to the address to open a README directly.

## How it works

```mermaid
graph LR
  E[Editor] -->|text| W[Render worker]
  W -->|changed blocks| P[Preview]
  P -->|import, public| G[GitHub API]
  P -->|sign in, commit| S[Server]
  S --> G
```

- **Rendering** (`src/render`) runs in a web worker. The source is cut at safe boundaries and unchanged segments are reused, so large files stay responsive. HTML is sanitised with GitHub's published allowlist before anything else touches it.
- **The page** (`src/main.js`, `src/ui`) is plain JavaScript with the CodeMirror editor. Only changed blocks are replaced, so images don't flicker. Highlighting, math and diagrams load the first time a document needs them.
- **The server** (`server`) has no dependencies. It keeps the GitHub token in an encrypted, HttpOnly cookie that page scripts can't read, and forwards only a short list of endpoints. It can write Markdown files and nothing else.

**Check with GitHub** sends the document to GitHub's Markdown API and shows what comes back. GitHub allows 60 anonymous requests an hour.

## Differences from github.com

- GeoJSON, TopoJSON and STL blocks appear as code, not as maps or models.
- Languages outside the bundled set (about 70) appear without colours.
- Images load straight from their source. GitHub serves them through its own cache.

## Development

```bash
npm install
npm test        # renderer, parser, URLs, server
npm run dev     # http://localhost:5173
npm run build
```

`npm run dev` forwards `/api` to `npm start`. To test sign-in there, set `BASE_URL=http://localhost:5173`.

To put it online, run `npm start` behind HTTPS with `BASE_URL` set to the public address and `HOST=0.0.0.0`. Without sign-in, the `dist` folder works on any static host.

## License

[MIT](LICENSE)
