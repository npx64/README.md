import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { emoji, icons } from './build/assets.js';
import { metaPolicy } from './server/csp.js';

/** Serves `virtual:icons` and `virtual:emoji` from build/assets.js. */
const assets = {
  name: 'studio-assets',
  resolveId: (id) => (id === 'virtual:icons' || id === 'virtual:emoji' ? '\0' + id : null),
  load(id) {
    if (id === '\0virtual:icons') return `export default ${JSON.stringify(icons)}`;
    if (id === '\0virtual:emoji') return `export default ${JSON.stringify(emoji)}`;
    return null;
  },
};

/** GitHub's stylesheet follows the OS theme. Ours must follow the in-app switch. */
const githubTheme = {
  name: 'studio-github-theme',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('github-markdown.css')) return null;
    let count = 0;
    const css = code.replace(
      /@media \(prefers-color-scheme: (dark|light)\) \{\s*\.markdown-body, \[data-theme="\1"\] \{([\s\S]*?)\}\s*\}/g,
      (_, theme, body) => (count++, `[data-theme="${theme}"] .markdown-body {${body}}`),
    );
    if (count !== 2) throw new Error('github-markdown-css changed its theme blocks; update the transform in vite.config.js');
    return { code: css, map: null };
  },
};

const html = {
  name: 'studio-html',
  transformIndexHtml: {
    order: 'pre',
    handler(source, context) {
      const page = source.replace(/<i data-icon="([\w-]+)"><\/i>/g, (_, name) => {
        if (!icons[name]) throw new Error(`Unknown icon in index.html: ${name}`);
        return icons[name];
      });
      // Dev needs inline scripts for hot reload, so the policy ships with builds only.
      return context.server ? page : page.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${metaPolicy}" />`);
    },
  },
};

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      // Its browser build decodes entities with `document`, which workers don't have.
      'decode-named-character-reference': fileURLToPath(new URL('node_modules/decode-named-character-reference/index.js', import.meta.url)),
    },
  },
  plugins: [assets, githubTheme, html],
  worker: { format: 'es', plugins: () => [assets] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, modulePreload: { polyfill: false } },
  server: { port: 5173, proxy: { '/api': 'http://localhost:4173' } },
});
