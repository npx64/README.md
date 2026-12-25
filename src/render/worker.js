import emoji from 'virtual:emoji';
import icons from 'virtual:icons';
import wasmUrl from 'vscode-oniguruma/release/onig.wasm?url';
import { createRenderer } from './renderer.js';

const renderer = createRenderer({
  emoji,
  icon: (name) => icons[name],
  async loadHighlighter() {
    const { common, createStarryNight } = await import('@wooorm/starry-night');
    return createStarryNight(common, { getOnigurumaUrlFetch: () => new URL(wasmUrl, self.location.href) });
  },
  loadExtraGrammars: async () => (await import('./languages.js')).extraGrammars,
  loadKatex: async () => (await import('katex')).default,
});

let latest = 0;

self.onmessage = async ({ data }) => {
  const { id, kind, source, repo } = data;
  latest = id;
  try {
    for (;;) {
      const started = performance.now();
      const result = kind === 'github' ? renderer.renderGithubHtml(source, { repo }) : renderer.render(source, { repo });
      const final = result.pending.size === 0;
      self.postMessage({ id, final, blocks: result.blocks, missingImages: result.missingImages, ms: performance.now() - started });
      if (final) return;
      // Show plain code and TeX now, then again once the grammars arrive.
      await Promise.all(result.pending);
      if (id !== latest) return;
    }
  } catch (error) {
    self.postMessage({ id, final: true, error: String(error?.message ?? error) });
  }
};
