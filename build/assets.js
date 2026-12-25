/** Build-time data: only the icons and emoji the app needs end up in the bundle. */
import { createRequire } from 'node:module';
import { gemoji } from 'gemoji';

const require = createRequire(import.meta.url);
const octicons = require('@primer/octicons');

const ICONS = `info light-bulb report alert stop link copy check book upload download repo git-branch
  git-pull-request git-commit sun moon x bold italic code heading list-unordered tasklist quote table image
  sign-out pencil columns eye sync file verified plus device-mobile device-desktop arrow-both
  triangle-down search`.split(/\s+/);

export const icons = Object.fromEntries(
  ICONS.map((name) => {
    if (!octicons[name]) throw new Error(`Unknown octicon: ${name}`);
    return [name, octicons[name].toSVG({ width: 16 })];
  }),
);

const custom = ['octocat', 'shipit', 'bowtie', 'neckbeard', 'trollface', 'atom', 'electron'];
export const emoji = {
  ...Object.fromEntries(gemoji.flatMap((entry) => entry.names.map((name) => [name, entry.emoji]))),
  ...Object.fromEntries(custom.map((name) => [name, `https://github.githubassets.com/images/icons/emoji/${name}.png`])),
};
