import 'github-markdown-css/github-markdown.css';
import './styles.css';
import { createEditor } from './ui/editor.js';
import { createPreview } from './ui/preview.js';
import { toast } from './ui/toast.js';
import { createRenderClient } from './render/client.js';
import * as github from './github.js';
import * as store from './store.js';
import { cleanFileName, decode, download, encode, looksLikeMarkdown, readFile } from './files.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
/** GitHub stops rendering a README past this size. */
const GITHUB_LIMIT = 500 * 1024;
const API_LIMIT = 400 * 1024;
const DESKTOP_WIDTH = 896;
const MOBILE_WIDTH = 390;

/** The open document. `source` says where it lives on GitHub, or null. */
const doc = { name: 'README.md', eol: '\n', bom: false, source: null, dirty: false };
let session = { configured: false, user: null };
let githubView = false; // Showing GitHub's own render rather than ours.
let missingImages = 0;
let draftKept = true;
let lastRender = 0;
let activePane = 'editor';
let syncScroll = store.preference('sync', true);

const narrow = matchMedia('(max-width: 760px)');

/* ---------- editor and preview ---------- */

const editor = createEditor({
  parent: $('editor'),
  onChange: changed,
  onCursor: cursorMoved,
  onScroll: () => activePane === 'editor' && queueSync(),
});

const scroller = $('preview-scroll');
const preview = createPreview({
  article: $('preview'),
  scroller,
  marker: $('marker'),
  loadPrivateImage: (path) => github.loadPrivateImage(doc.source, path),
  onRelativeLink: () => toast('This link is relative to a repository.', { action: { label: 'Link a repository', run: openImport } }),
  onJump(line) {
    if (document.body.dataset.view === 'preview') setView(narrow.matches ? 'write' : 'split');
    activePane = 'editor';
    editor.goToLine(line);
  },
});

const renderer = createRenderClient((result, request) => {
  if (result.error) {
    showEmpty(false);
    $('render-time').textContent = '';
    toast(`The preview couldn't be updated. ${result.error}`, { kind: 'error' });
    return;
  }
  if (request?.kind === 'github' && !githubView) return; // Typing has already moved on.
  if (request?.kind === 'markdown' && githubView) return;
  lastRender = result.ms;
  preview.update(result.blocks, editor.lines);
  missingImages = result.missingImages;
  $('render-time').textContent = githubView ? "GitHub's own render" : `Rendered in ${Math.max(1, Math.round(result.ms))} ms`;
  showEmpty(!request.source.trim());
  updateNotice();
  moveMarker();
});

let renderTimer = 0;
function render(now = false) {
  clearTimeout(renderTimer);
  const run = () => renderer.render({ kind: 'markdown', source: editor.getText(), repo: doc.source });
  if (now) run();
  else renderTimer = setTimeout(run, Math.min(500, Math.max(16, lastRender * 0.6)));
}

function showEmpty(empty) {
  $('empty').hidden = !empty;
  $('readme-box').hidden = empty;
}

function changed() {
  leaveGithubView(false);
  setDirty(true);
  render();
  scheduleDraft();
  scheduleCounts();
}

function cursorMoved() {
  const { line, column } = editor.cursor();
  $('position').textContent = `Ln ${line.toLocaleString()}, Col ${column.toLocaleString()}`;
  moveMarker();
}

let markerFrame = 0;
function moveMarker() {
  cancelAnimationFrame(markerFrame);
  markerFrame = requestAnimationFrame(() => {
    if (document.body.dataset.view !== 'split' || githubView || $('readme-box').hidden) $('marker').style.opacity = 0;
    else preview.mark(editor.cursor().line);
  });
}

let countTimer = 0;
function scheduleCounts() {
  clearTimeout(countTimer);
  countTimer = setTimeout(() => {
    const text = editor.getText();
    let words = 0;
    for (const _ of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)) words++; // eslint-disable-line no-unused-vars
    doc.size = encode(text, doc).length;
    $('counts').textContent = `${words.toLocaleString()} word${words === 1 ? '' : 's'}, ${formatSize(doc.size)}`;
    updateNotice();
  }, 300);
}

const formatSize = (size) =>
  size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;

/** One line for the thing most worth knowing. */
function updateNotice() {
  const notice = $('notice');
  let text = '';
  if (doc.size > GITHUB_LIMIT) text = 'GitHub cuts off READMEs over 500 KB';
  else if (!draftKept) text = 'Too large to keep as a draft. Download to save your work';
  else if (missingImages && !doc.source) text = `${missingImages} relative image${missingImages === 1 ? ' needs' : 's need'} a linked repository`;
  notice.hidden = !text;
  notice.textContent = text;
  notice.dataset.action = text.includes('linked repository') ? 'link' : '';
}

/* ---------- scroll sync: the pane being used leads ---------- */

for (const [node, name] of [[editor.view.dom, 'editor'], [scroller, 'preview']]) {
  for (const type of ['pointerenter', 'pointerdown', 'wheel', 'touchstart', 'focusin', 'keydown']) {
    node.addEventListener(type, () => (activePane = name), { passive: true, capture: true });
  }
}
scroller.addEventListener('scroll', () => activePane === 'preview' && queueSync(), { passive: true });

let syncFrame = 0;
function queueSync() {
  if (!syncScroll || document.body.dataset.view !== 'split') return;
  cancelAnimationFrame(syncFrame);
  syncFrame = requestAnimationFrame(() => {
    const [from, to] = activePane === 'editor' ? [editor.view.scrollDOM, scroller] : [scroller, editor.view.scrollDOM];
    const range = from.scrollHeight - from.clientHeight;
    if (from.scrollTop <= 0) to.scrollTop = 0;
    else if (from.scrollTop >= range - 2) to.scrollTop = to.scrollHeight;
    else if (activePane === 'editor') {
      const offset = preview.offsetOf(editor.topLine());
      to.scrollTop = offset ?? (from.scrollTop / range) * (to.scrollHeight - to.clientHeight);
    } else {
      const line = preview.lineAt(from.scrollTop);
      if (line) editor.scrollToLine(line);
      else to.scrollTop = (from.scrollTop / range) * (to.scrollHeight - to.clientHeight);
    }
  });
}

/* ---------- document ---------- */

function setDirty(value) {
  doc.dirty = value;
  $('dirty').hidden = !value;
  document.title = `${value ? '• ' : ''}${doc.name} - read.me`;
}

function showFile() {
  const { source } = doc;
  $('file-name').value = source ? source.path : doc.name;
  $('file-name').readOnly = Boolean(source);
  $('repo-link').hidden = !source;
  if (source) {
    $('repo-link').textContent = `${source.owner}/${source.repo}`;
    $('repo-link').href = source.url ?? `https://github.com/${source.owner}/${source.repo}`;
    $('repo-link').title = `On ${source.ref}`;
  }
  sizeFileName();
}

const sizeFileName = () => ($('file-name').style.width = `calc(${Math.min(34, Math.max(6, $('file-name').value.length))}ch + 14px)`);

const snapshot = () => ({ text: editor.getText(), name: doc.name, eol: doc.eol, bom: doc.bom, source: doc.source, dirty: doc.dirty });

function load(next) {
  clearTimeout(renderTimer);
  leaveGithubView(false);
  preview.reset();
  Object.assign(doc, { name: next.name, eol: next.eol ?? '\n', bom: next.bom ?? false, source: next.source ?? null });
  editor.setText(next.text);
  scroller.scrollTop = 0;
  setDirty(next.dirty ?? false);
  showFile();
  cursorMoved();
  render(true);
  scheduleCounts();
  scheduleDraft();
}

/** Loads a document, and offers the old one back if it had unsaved edits. */
function replace(next, message) {
  const previous = doc.dirty && editor.length ? snapshot() : null;
  load(next);
  if (previous) toast(message, { action: { label: 'Undo', run: () => load(previous) }, duration: 12000 });
  else toast(message);
}

let draftTimer = 0;
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(keepDraft, 600);
}
function keepDraft() {
  clearTimeout(draftTimer);
  const kept = store.saveDraft(snapshot());
  if (kept !== draftKept) {
    draftKept = kept;
    updateNotice();
  }
}
addEventListener('pagehide', keepDraft);
document.addEventListener('visibilitychange', () => document.hidden && keepDraft());
addEventListener('beforeunload', (event) => {
  if (doc.dirty && !store.saveDraft(snapshot())) event.preventDefault();
});

/* ---------- files ---------- */

async function openFile(file) {
  if (!file) return;
  if (!looksLikeMarkdown(file)) {
    toast(`${file.name} isn't a Markdown file. Use .md, .markdown or .txt.`, { kind: 'error' });
    return;
  }
  try {
    const { notice, ...content } = await readFile(file);
    replace({ ...content, name: file.name }, notice ?? `Opened ${file.name}`);
  } catch (error) {
    toast(error.message, { kind: 'error' });
  }
}

const chooseFile = () => $('file-input').click();
$('open').onclick = $('empty-open').onclick = chooseFile;
$('file-input').onchange = ({ target }) => {
  openFile(target.files[0]);
  target.value = '';
};
$('empty-example').onclick = async () => {
  const { default: text } = await import('./example.js');
  load({ text, name: 'README.md' });
};

function save() {
  const name = doc.source ? doc.source.path.split('/').pop() : doc.name;
  download(name, encode(editor.getText(), doc));
  // A linked file still differs from GitHub until it is committed.
  if (!doc.source) setDirty(false);
  scheduleDraft();
  toast(`Downloaded ${name}`);
}
$('download').onclick = save;

$('file-name').oninput = sizeFileName;
$('file-name').onchange = () => {
  if (doc.source) return;
  doc.name = cleanFileName($('file-name').value);
  showFile();
  setDirty(doc.dirty);
  scheduleDraft();
};
$('file-name').onkeydown = (event) => event.key === 'Enter' && event.target.blur();

const hasFiles = (transfer) => transfer?.types.includes('Files');
let dragDepth = 0;
addEventListener('dragenter', (event) => {
  if (!hasFiles(event.dataTransfer)) return;
  dragDepth++;
  $('drop').hidden = false;
});
addEventListener('dragleave', (event) => {
  if (hasFiles(event.dataTransfer) && --dragDepth <= 0) $('drop').hidden = true;
});
addEventListener('dragover', (event) => hasFiles(event.dataTransfer) && event.preventDefault());
addEventListener('drop', (event) => {
  if (!hasFiles(event.dataTransfer)) return;
  event.preventDefault();
  event.stopPropagation();
  dragDepth = 0;
  $('drop').hidden = true;
  const files = [...event.dataTransfer.files];
  openFile(files.find(looksLikeMarkdown) ?? files[0]);
}, true);
addEventListener('paste', (event) => {
  const file = [...(event.clipboardData?.files ?? [])].find(looksLikeMarkdown);
  if (file) {
    event.preventDefault();
    event.stopPropagation();
    openFile(file);
  } else if (event.target === document.body || scroller.contains(event.target)) {
    // Pasting anywhere outside a field goes to the editor.
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    editor.view.dispatch(editor.view.state.replaceSelection(text.replace(/\r\n?/g, '\n')));
    editor.view.focus();
  }
}, true);

/* ---------- layout ---------- */

function pressed(attribute, value) {
  for (const button of document.querySelectorAll(`[data-${attribute}]`)) {
    button.setAttribute('aria-pressed', button.getAttribute(`data-${attribute}`) === value);
  }
}

function setView(view) {
  if (narrow.matches && view === 'split') view = 'write';
  document.body.dataset.view = view;
  pressed('set-view', view);
  if (!narrow.matches) store.setPreference('view', view);
  preview.invalidate();
  fitPreview();
  moveMarker();
}
for (const button of document.querySelectorAll('[data-set-view]')) button.onclick = () => setView(button.dataset.setView);
narrow.onchange = () => setView(store.preference('view', 'split'));

let width = store.preference('width', 'fit');
function setWidth(value) {
  width = value;
  pressed('set-width', value);
  store.setPreference('width', value);
  $('readme-box').dataset.width = value;
  fitPreview();
}
for (const button of document.querySelectorAll('[data-set-width]')) button.onclick = () => setWidth(button.dataset.setWidth);

/** Desktop and mobile keep their true width, shrinking only when the pane is narrower. */
function fitPreview() {
  const box = $('readme-box');
  const target = width === 'desktop' ? DESKTOP_WIDTH : width === 'mobile' ? MOBILE_WIDTH : 0;
  const room = scroller.clientWidth - (narrow.matches ? 16 : 40);
  const scale = target && room > 0 ? Math.min(1, room / target) : 1;
  box.style.width = target ? `${target}px` : '';
  box.style.zoom = scale === 1 ? '' : scale;
  $('scale').hidden = scale === 1;
  $('scale').textContent = `${Math.round(scale * 100)}%`;
  preview.invalidate();
  moveMarker();
}
new ResizeObserver(fitPreview).observe(scroller);
new ResizeObserver(moveMarker).observe($('preview'));

const divider = $('divider');
function setSplit(percent) {
  const value = Math.round(Math.min(80, Math.max(20, percent)) * 10) / 10;
  $('workspace').style.setProperty('--split', `${value}%`);
  divider.setAttribute('aria-valuenow', Math.round(value));
  store.setPreference('split', value);
}
divider.onpointerdown = (event) => {
  divider.setPointerCapture(event.pointerId);
  document.body.classList.add('resizing');
  divider.onpointermove = ({ clientX }) => {
    const box = $('workspace').getBoundingClientRect();
    setSplit(((clientX - box.left) / box.width) * 100);
  };
};
divider.onpointerup = divider.onpointercancel = () => {
  divider.onpointermove = null;
  document.body.classList.remove('resizing');
};
divider.ondblclick = () => setSplit(50);
divider.onkeydown = (event) => {
  const step = { ArrowLeft: -2, ArrowRight: 2 }[event.key];
  if (step) setSplit(Number(divider.getAttribute('aria-valuenow')) + step);
};

$('theme').onclick = () => {
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  const apply = () => {
    root.dataset.theme = next;
    preview.setTheme(next);
  };
  store.setTheme(next);
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply);
  else apply();
};

$('sync').onclick = () => {
  syncScroll = !syncScroll;
  $('sync').setAttribute('aria-pressed', syncScroll);
  store.setPreference('sync', syncScroll);
  queueSync();
};
$('notice').onclick = () => $('notice').dataset.action === 'link' && openImport();

for (const button of document.querySelectorAll('[data-format]')) {
  button.setAttribute('aria-label', button.title);
  button.onmousedown = (event) => event.preventDefault(); // Keep the selection.
  button.onclick = () => editor.format(button.dataset.format);
}

addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  const key = event.key.toLowerCase();
  if (key !== 's' && key !== 'o') return;
  event.preventDefault();
  if (document.querySelector('dialog[open]')) return;
  if (key === 's') save();
  else chooseFile();
});

/* ---------- GitHub's own render ---------- */

function leaveGithubView(rerender = true) {
  if (!githubView) return;
  githubView = false;
  $('verify').setAttribute('aria-pressed', 'false');
  $('verify-label').textContent = 'Check with GitHub';
  if (rerender) render(true);
}

$('verify').onclick = async () => {
  if (githubView) return leaveGithubView();
  const text = editor.getText();
  if (!text.trim()) return;
  if (encode(text).length > API_LIMIT) {
    toast("GitHub's Markdown API only accepts documents up to 400 KB.", { kind: 'error' });
    return;
  }
  $('verify').disabled = true;
  $('verify-label').textContent = 'Asking GitHub…';
  try {
    const html = await github.renderOnGitHub(text);
    if (editor.getText() !== text) return;
    githubView = true;
    $('verify').setAttribute('aria-pressed', 'true');
    renderer.render({ kind: 'github', source: html, repo: doc.source });
  } catch (error) {
    toast(error.message, { kind: 'error' });
  } finally {
    $('verify').disabled = false;
    $('verify-label').textContent = githubView ? 'Back to live preview' : 'Check with GitHub';
  }
};

/* ---------- dialogs ---------- */

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
  });
}

function showError(id, message = '') {
  $(id).textContent = message;
  $(id).hidden = !message;
}

async function busy(button, label, task) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}

let reposLoaded = false;
async function openImport() {
  showError('import-error');
  $('link-only').hidden = !editor.length;
  $('import-dialog').showModal();
  $('import-url').select();
  if (session.user && !reposLoaded) {
    reposLoaded = true;
    try {
      const repos = await github.listRepos();
      $('repo-list').replaceChildren(...repos.map(({ full_name }) => Object.assign(document.createElement('option'), { value: full_name })));
    } catch {
      reposLoaded = false; // Suggestions are a bonus.
    }
  }
}
$('import').onclick = $('empty-import').onclick = openImport;

async function runImport(url) {
  const { bytes, source } = await github.importReadme(url);
  const { notice, ...content } = decode(bytes);
  replace({ ...content, name: source.path.split('/').pop(), source }, notice ?? `Imported ${source.path} from ${source.owner}/${source.repo}`);
}

$('import-form').onsubmit = (event) => {
  event.preventDefault();
  if ($('import-submit').disabled) return;
  showError('import-error');
  busy($('import-submit'), 'Importing…', async () => {
    try {
      await runImport($('import-url').value);
      $('import-dialog').close();
    } catch (error) {
      showError('import-error', error.message);
    }
  });
};

$('link-only').onclick = () => {
  showError('import-error');
  busy($('link-only'), 'Linking…', async () => {
    try {
      const { source } = await github.importReadme($('import-url').value, { metadataOnly: true });
      preview.reset();
      doc.source = source;
      setDirty(true);
      showFile();
      render(true);
      scheduleDraft();
      $('import-dialog').close();
      toast(`Linked to ${source.owner}/${source.repo}. Your text is unchanged.`);
    } catch (error) {
      showError('import-error', error.message);
    }
  });
};

/* ---------- sign-in and committing ---------- */

function showSession() {
  const { user } = session;
  $('account').hidden = !user;
  $('account-menu').hidden = true;
  $('commit-label').textContent = user ? 'Commit' : 'Sign in to commit';
  if (user) {
    $('avatar').src = user.avatar;
    $('account').setAttribute('aria-label', `Account: ${user.login}`);
    $('account-name').textContent = `Signed in as ${user.login}`;
  }
}

$('account').onclick = () => ($('account-menu').hidden = !$('account-menu').hidden);
addEventListener('click', (event) => {
  if (!event.target.closest('#account, #account-menu')) $('account-menu').hidden = true;
});
addEventListener('keydown', (event) => event.key === 'Escape' && ($('account-menu').hidden = true));
$('sign-out').onclick = async () => {
  try {
    await github.signOut();
    session.user = null;
    reposLoaded = false;
    showSession();
    toast('Signed out');
  } catch {
    toast("Couldn't sign out. Check your connection and try again.", { kind: 'error' });
  }
};

$('commit').onclick = async () => {
  if (!session.user) {
    if (session.configured) {
      keepDraft();
      location.assign('./api/auth/login');
    } else {
      $('setup-callback').textContent = `${location.origin}/api/auth/callback`;
      $('setup-dialog').showModal();
    }
    return;
  }
  if (!editor.length) return toast('Write something first, then commit it.');
  if (!doc.source) {
    toast('Choose where this README belongs, then commit.');
    $('import-url').value ||= '';
    return openImport();
  }
  $('commit').disabled = true;
  try {
    // Imported before signing in: find out what this account may do.
    if (!doc.source.canPush) {
      const { owner, repo, path, ref, sha } = doc.source;
      const where = ref === 'HEAD' ? `${owner}/${repo}` : `https://github.com/${owner}/${repo}/blob/${ref}/${path}`;
      const { source } = await github.importReadme(where, { metadataOnly: true });
      doc.source = { ...source, sha: sha ?? source.sha };
      showFile();
    }
    if (!doc.source.canPush) {
      toast(`You don't have write access to ${doc.source.owner}/${doc.source.repo}. Fork it, then link your fork.`, { kind: 'error' });
      return;
    }
    openCommit();
  } catch (error) {
    toast(error.message, { kind: 'error' });
  } finally {
    $('commit').disabled = false;
  }
};

function openCommit() {
  const { source } = doc;
  const isNew = !source.sha;
  $('commit-target').textContent = `${source.owner}/${source.repo}, ${source.path}`;
  $('commit-ref').textContent = source.ref;
  $('commit-message').value = `${isNew ? 'Create' : 'Update'} ${source.path.split('/').pop()}`;
  $('commit-description').value = '';
  $('commit-branch').value = `readme-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 6)}`;
  $('commit-overwrite').hidden = true;
  showError('commit-error');
  updateMode();
  $('commit-dialog').showModal();
  $('commit-message').select();
}

const commitMode = () => $('commit-form').elements.mode.value;
function updateMode() {
  const branch = commitMode() === 'branch';
  $('commit-branch').hidden = !branch;
  $('commit-submit').textContent = branch ? 'Open pull request' : 'Commit changes';
}
for (const radio of $('commit-form').elements.mode) radio.onchange = updateMode;

function commit(overwrite) {
  const title = $('commit-message').value.trim();
  const branch = commitMode() === 'branch' ? $('commit-branch').value.trim() : null;
  if (!title) return showError('commit-error', 'Add a commit message.');
  // eslint-disable-next-line no-control-regex
  if (branch !== null && (!branch || /[\s~^:?*[\\\u0000-\u001f]|\.\.|^[-/.]|[/.]$|\.lock$|@\{|\/\//.test(branch))) {
    return showError('commit-error', "That branch name isn't valid. Use letters, numbers and dashes.");
  }
  showError('commit-error');
  const text = editor.getText();
  const description = $('commit-description').value.trim();
  const { source } = doc;
  busy($(overwrite ? 'commit-overwrite' : 'commit-submit'), 'Committing…', async () => {
    try {
      const result = await github.commitFile(source, {
        bytes: encode(text, doc),
        message: description ? `${title}\n\n${description}` : title,
        branch,
        overwrite,
      });
      $('commit-dialog').close();
      if (doc.source === source) {
        doc.source = { ...source, sha: result.sha, ref: result.ref };
        if (editor.getText() === text) setDirty(false);
        showFile();
        scheduleDraft();
      }
      toast(
        result.pullFailed ? 'Committed, but the pull request needs to be opened on GitHub.' : branch ? `Opened pull request #${result.number}` : `Committed to ${source.ref}`,
        { kind: 'success', action: { label: 'View on GitHub', href: result.url } },
      );
    } catch (error) {
      $('commit-overwrite').hidden = !error.conflict;
      showError('commit-error', error.conflict ? `${error.message} Import it again to see the changes, or overwrite them.` : error.message);
    }
  }).then(updateMode);
}
$('commit-form').onsubmit = (event) => {
  event.preventDefault();
  if (!$('commit-submit').disabled) commit(false);
};
$('commit-overwrite').onclick = () => commit(true);

/* ---------- start ---------- */

setSplit(store.preference('split', 50));
setWidth(width);
setView(store.preference('view', 'split'));
$('sync').setAttribute('aria-pressed', syncScroll);

const params = new URLSearchParams(location.search);
const draft = store.loadDraft();
load(draft?.text ? { ...draft, name: draft.name ?? 'README.md' } : { text: '', name: 'README.md' });
if (!narrow.matches) editor.view.focus();

github.loadSession(() => {
  session.user = null;
  showSession();
}).then((value) => {
  session = value;
  showSession();
  const problem = params.get('signin');
  if (problem) {
    toast({ cancelled: 'GitHub sign-in was cancelled.', expired: 'That sign-in link expired. Try again.' }[problem] ?? "GitHub sign-in didn't work. Try again.", { kind: 'error' });
  }
  // ?repo=owner/name opens a README directly, so previews can be shared.
  const repo = params.get('repo');
  if (repo) runImport(repo).catch((error) => toast(error.message, { kind: 'error' }));
  if (problem || repo) history.replaceState(null, '', location.pathname);
});
