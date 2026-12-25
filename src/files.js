/** Bytes ↔ text, without surprising anyone's line endings or encoding. */
export const MAX_FILE = 10 * 1024 * 1024;
const EXTENSIONS = /\.(?:md|markdown|mdown|mkdn?|txt)$/i;

export class FileError extends Error {}

export const looksLikeMarkdown = (file) => EXTENSIONS.test(file.name) || /^text\/(?:markdown|plain)/.test(file.type);

/** Returns { text, eol, bom, notice }. The editor works in \n; the original style is kept for export. */
export function decode(bytes) {
  let notice = null;
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  else if (bytes.subarray(0, 8000).includes(0)) throw new FileError("That file isn't text, so it can't be opened as Markdown.");
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
    notice = "This file wasn't UTF-8. It was converted, so check any accented characters.";
  }
  if (encoding !== 'utf-8') notice = 'This file was UTF-16. It will be saved as UTF-8, which GitHub expects.';
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return { text: text.replace(/\r\n?/g, '\n'), eol: crlf > lf ? '\r\n' : '\n', bom, notice };
}

export function encode(text, { eol = '\n', bom = false } = {}) {
  return new TextEncoder().encode((bom ? '\ufeff' : '') + (eol === '\n' ? text : text.replace(/\n/g, eol)));
}

export async function readFile(file) {
  if (file.size > MAX_FILE) throw new FileError(`${file.name} is larger than 10 MB.`);
  return decode(new Uint8Array(await file.arrayBuffer()));
}

export function download(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/markdown;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function base64ToBytes(value) {
  return Uint8Array.from(atob(value.replace(/\s/g, '')), (char) => char.charCodeAt(0));
}

/** Windows and GitHub both dislike these in file names. */
export function cleanFileName(value) {
  const name = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/^\.+$/, '');
  if (!name) return 'README.md';
  return EXTENSIONS.test(name) ? name : `${name}.md`;
}
