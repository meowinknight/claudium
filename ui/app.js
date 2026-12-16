'use strict';
/* ---------- dom helpers ---------- */
const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false || k === 'size') continue;
    if (k === 'class') el.className = v;
    else if (k === 'icon') el.innerHTML = icon(v, props.size);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(kid => kid != null && kid !== false));
  return el;
}
const fragment = html => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstChild; };
const svg = (name, size) => fragment(icon(name, size));
const ib = (name, label, onclick, cls = '', size = 18) => h('button', { class: 'ib ' + cls, icon: name, size, title: label, ariaLabel: label, onclick });
const uid = () => crypto.randomUUID();

/* ---------- state ---------- */
const ENGINES = [
  ['Google', 'https://www.google.com/search?q=%s'], ['DuckDuckGo', 'https://duckduckgo.com/?q=%s'],
  ['Brave', 'https://search.brave.com/search?q=%s'], ['Bing', 'https://www.bing.com/search?q=%s'],
  ['Startpage', 'https://www.startpage.com/do/search?q=%s'], ['Ecosia', 'https://www.ecosia.org/search?q=%s'],
  ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search=%s'], ['YouTube', 'https://www.youtube.com/results?search_query=%s'],
  ['GitHub', 'https://github.com/search?q=%s']
];
const S = {
  settings: { name: '', engine: 'Google', restore: true, history: true, cookies: 'keep', mascot: true, panel: true, collapsed: false },
  groups: [], tabs: [], active: null, bookmarks: [], history: []
};
const closed = [];
const downloads = new Map();
const started = Date.now();
let visited = 0;
let split = null; // [leftTabId, rightTabId]
let lastMetrics = null;
let sitePerms = {};

const tabById = id => S.tabs.find(t => t.id === id);
const active = () => tabById(S.active);
const engineUrl = () => ENGINES.find(e => e[0] === S.settings.engine)[1];
const ordered = () => [...S.groups.map(g => g.id), null].flatMap(gid => S.tabs.filter(t => t.gid === gid));
const parse = url => { try { return new URL(url); } catch { return null; } };
const hostOf = url => { const u = parse(url); return u ? (u.protocol === 'file:' ? 'Local file' : u.host) : ''; };
const titleOf = t => t.title || (t.url ? hostOf(t.url) : t.private ? 'New private tab' : 'New tab');

const snapshot = () => ({
  settings: S.settings, groups: S.groups, bookmarks: S.bookmarks, history: S.history, active: S.active,
  tabs: S.tabs.filter(t => !t.private).map(({ id, url, title, gid }) => ({ id, url, title, gid }))
});
let saveTimer;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => claudium.save(snapshot()), 400); };
addEventListener('beforeunload', () => claudium.saveSync(snapshot()));

/* ---------- tabs ---------- */
function newTab({ url = null, gid = null, priv = false, background = false, title = '' } = {}) {
  const t = { id: uid(), url, title, gid, private: priv };
  S.tabs.push(t);
  if (url) createView(t);
  if (background) render(); else activate(t.id);
  save();
  return t;
}
function activate(id) {
  const t = tabById(id);
  if (!t) return;
  hideFind();
  S.active = id;
  t.unread = false;
  t.used = Date.now();
  if (split && !split.includes(id)) split = null;
  if (t.url && !t.view) createView(t);
  layout();
  render();
  save();
  if (t.url) t.view?.focus(); else $('home').querySelector('textarea')?.focus();
}
function closeTab(id) {
  const t = tabById(id);
  if (!t) return;
  const order = ordered();
  const i = order.indexOf(t);
  if (t.url && !t.private) closed.push({ url: t.url, title: t.title, gid: t.gid });
  t.view?.remove();
  S.tabs.splice(S.tabs.indexOf(t), 1);
  if (split?.includes(id)) split = null;
  if (t.private && !S.tabs.some(x => x.private)) claudium.clearPrivate();
  save();
  if (S.active !== id) { layout(); render(); return; }
  const next = order[i + 1] || order[i - 1];
  if (next) activate(next.id); else newTab();
}
function go(t, url) {
  t.url = url;
  t.error = null;
  if (!t.view) createView(t);
  else if (t.ready) t.view.loadURL(url).catch(() => {}); // failures arrive through did-fail-load
  else t.view.src = url;
  layout();
  render();
  if (t.id === S.active) t.view.focus();
}
const openText = (text, t = active()) => { const url = toUrl(text, engineUrl()); if (url) go(t, url); };

function createView(t) {
  const v = document.createElement('webview');
  v.setAttribute('partition', t.private ? 'private' : 'persist:web');
  v.setAttribute('allowpopups', '');
  v.setAttribute('src', t.url);
  t.view = v;
  t.ready = false;
  const on = (name, fn) => v.addEventListener(name, e => { if (tabById(t.id) && t.view === v) fn(e); });
  on('dom-ready', () => { t.ready = true; t.wcid = v.getWebContentsId(); if (t.muted) v.setAudioMuted(true); sync(t); });
  on('did-start-loading', () => { t.loading = true; render(); });
  on('did-stop-loading', () => { t.loading = false; if (t.id !== S.active && !split?.includes(t.id)) t.unread = true; sync(t); });
  on('did-navigate', e => {
    if (e.url === 'about:blank') return;
    t.url = e.url;
    t.error = null;
    t.title = '';
    visited++;
    remember(t);
    sync(t);
  });
  on('did-navigate-in-page', e => { if (e.isMainFrame) { t.url = e.url; remember(t); sync(t); } });
  on('page-title-updated', e => {
    t.title = e.title;
    if (!t.private && S.history[0]?.url === t.url) S.history[0].title = e.title;
    render();
    save();
  });
  on('did-fail-load', e => {
    if (!e.isMainFrame || e.errorCode === -3) return; // -3: aborted by a newer navigation or a download
    t.error = { code: e.errorCode, text: e.errorDescription };
    if (e.validatedURL) t.url = e.validatedURL;
    t.title = '';
    t.loading = false;
    layout();
    render();
  });
  on('render-process-gone', e => { t.error = { text: e.details?.reason || 'crashed', crash: true }; t.loading = false; layout(); render(); });
  on('media-started-playing', () => { t.audio = true; render(); });
  on('media-paused', () => { t.audio = false; render(); });
  on('update-target-url', e => { $('status').hidden = !e.url; $('status').textContent = e.url; });
  on('found-in-page', e => { const r = e.result; $('find').querySelector('.n').textContent = `${r.activeMatchOrdinal}/${r.matches}`; });
  on('devtools-opened', () => { t.dev = true; render(); });
  on('devtools-closed', () => { t.dev = false; render(); });
  on('enter-html-full-screen', () => document.body.classList.add('fs'));
  on('leave-html-full-screen', () => document.body.classList.remove('fs'));
  on('close', () => closeTab(t.id));
  on('focus', () => { if (split?.includes(t.id) && S.active !== t.id) { hideFind(); S.active = t.id; layout(); render(); } });
  on('context-menu', e => pageMenu(t, e.params));
  $('stage').prepend(v);
}
function sync(t) {
  if (t.ready) { t.canBack = t.view.canGoBack(); t.canFwd = t.view.canGoForward(); }
  layout();
  render();
  save();
}
function remember(t) {
  if (t.private || !S.settings.history || !/^(https?|file):/.test(t.url)) return;
  if (S.history[0]?.url === t.url) { S.history[0].at = Date.now(); return; }
  S.history.unshift({ url: t.url, title: t.title || hostOf(t.url), at: Date.now() });
  S.history.length = Math.min(S.history.length, 3000);
}
function layout() {
  const cur = active();
  for (const t of S.tabs) {
    if (!t.view) continue;
    const pos = split ? split.indexOf(t.id) : -1;
    const shown = split ? pos >= 0 : t === cur && !t.error;
    t.view.className = [shown && 'show', pos >= 0 && 'half', pos === 1 && 'r'].filter(Boolean).join(' ');
  }
  $('error')?.remove();
  if (cur?.error) $('stage').append(errorPage(cur));
  $('home').hidden = !!cur?.url;
  if (cur && !cur.url && $('home').dataset.tab !== cur.id) renderHome();
}
function errorPage(t) {
  const { code, text, crash } = t.error;
  const cert = code <= -200 && code > -300;
  return h('div', { id: 'error' }, clawd(crash || cert ? 'dizzy' : 'search', { scale: 5 }),
    h('h2', {}, crash ? 'This page stopped working' : cert ? 'This connection isn’t private' : `Can’t reach ${hostOf(t.url) || 'this page'}`),
    h('p', {}, crash ? 'The page’s process ended. Reloading starts a new one.'
      : cert ? `${hostOf(t.url)} sent a certificate that can’t be trusted, so the page was not loaded.`
      : 'Check the address and your connection, then try again.'),
    h('p', {}, text),
    h('button', { class: 'btn', onclick: () => reload(t) }, 'Try again'));
}
function reload(t, hard) {
  if (!t?.url) return;
  if (t.error?.crash) { t.view.remove(); t.view = null; }
  if (t.error) go(t, t.url);
  else if (t.ready) hard ? t.view.reloadIgnoringCache() : t.view.reload();
}
function toggleSplit() {
  const cur = active();
  if (split) split = null;
  else {
    const other = cur.url && S.tabs.filter(t => t !== cur && t.url).sort((a, b) => (b.used || 0) - (a.used || 0))[0];
    if (!other) return toast('Open two pages first, then split');
    if (!other.view) createView(other);
    split = [cur.id, other.id];
  }
  layout();
  render();
}
function toggleMute(t) { t.muted = !t.muted; if (t.ready) t.view.setAudioMuted(t.muted); render(); }
function devtools() {
  const t = active();
  if (t.ready) t.view.isDevToolsOpened() ? t.view.closeDevTools() : t.view.openDevTools();
}
const marked = t => S.bookmarks.some(b => b.url === t.url);
function bookmark(t) {
  if (!t.url) return;
  const i = S.bookmarks.findIndex(b => b.url === t.url);
  if (i >= 0) S.bookmarks.splice(i, 1); else S.bookmarks.unshift({ url: t.url, title: titleOf(t) });
  toast(i >= 0 ? 'Bookmark removed' : 'Bookmark saved');
  render();
  save();
}
async function openFile() {
  const url = await claudium.openFile();
  if (url) active().url ? newTab({ url }) : go(active(), url);
}
function copyLink(t) { claudium.copy(t.url); toast('Link copied'); }
async function newGroup(t) {
  const name = (await ask({ title: 'New group', input: '', placeholder: 'Group name', ok: 'Create' }))?.trim();
  if (!name) return;
  const g = { id: uid(), name, shut: false };
  S.groups.push(g);
  if (t) t.gid = g.id; else newTab({ gid: g.id });
  refreshHome();
  render();
  save();
}
function moveTab(t, gid, before) {
  if (before === t) return;
  t.gid = gid;
  S.tabs.splice(S.tabs.indexOf(t), 1);
  S.tabs.splice(before ? S.tabs.indexOf(before) : S.tabs.length, 0, t);
  refreshHome();
  render();
  save();
}
function dropGroup(g) {
  S.tabs.forEach(t => { if (t.gid === g.id) t.gid = null; });
  S.groups.splice(S.groups.indexOf(g), 1);
  refreshHome();
  render();
  save();
}

/* ---------- menus: plain section data, one renderer ---------- */
let closeMenu = () => {};
function menu(anchor, sections, { align = 'start', side = 'bottom', width, keys, cls = '' } = {}) {
  closeMenu();
  const isPoint = !(anchor instanceof Element);
  const pops = [];
  const dismiss = refocus => {
    pops.splice(0).forEach(p => p.remove());
    blocker.remove();
    closeMenu = () => {};
    if (isPoint) return;
    anchor.classList.remove('open');
    if (refocus) anchor.focus();
  };
  const blocker = h('div', { class: 'catch', onmousedown: () => dismiss(), oncontextmenu: e => { e.preventDefault(); dismiss(); } });
  $('layer').append(blocker);
  if (!isPoint) anchor.classList.add('open');
  closeMenu = dismiss;

  const place = (pop, x, y) => {
    pop.style.left = Math.max(8, Math.min(x, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(y, innerHeight - pop.offsetHeight - 8)) + 'px';
  };
  const build = (secs, depth) => {
    const pop = h('div', { class: 'pop ' + cls, role: 'menu', tabIndex: -1 });
    secs.filter(s => s.items.some(Boolean)).forEach((s, i) => {
      if (i) pop.append(h('hr'));
      if (s.header) pop.append(h('div', { class: 'mh ell' }, s.header));
      for (const it of s.items.filter(Boolean)) {
        if (it === '-') { pop.append(h('hr')); continue; }
        const el = h('button', { class: 'mi' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: it.disabled },
          it.icon && svg(it.icon), h('span', { class: 'ell' }, it.label),
          h('span', { class: 'end' }, it.hint, it.checked && h('span', { class: 'tick' }, svg('check', 16)), it.items && svg('chevRight', 14)));
        const openSub = focus => {
          pops.splice(depth + 1).forEach(p => p.remove());
          pop.querySelector('.mi.open')?.classList.remove('open');
          if (!it.items) return;
          el.classList.add('open');
          const sub = build([{ items: it.items }], depth + 1);
          const r = el.getBoundingClientRect(), b = pop.getBoundingClientRect();
          place(sub, b.right + 2 + sub.offsetWidth > innerWidth ? b.left - sub.offsetWidth - 2 : b.right + 2, r.top - 7);
          if (focus) sub.querySelector('.mi:not(:disabled)')?.focus();
        };
        el.addEventListener('mouseenter', () => openSub());
        el.addEventListener('click', () => { if (it.items) openSub(true); else { dismiss(); it.run(); } });
        el.addEventListener('keydown', e => { if (e.key === 'ArrowRight' && it.items) openSub(true); });
        pop.append(el);
      }
    });
    pop.addEventListener('keydown', e => {
      const list = [...pop.querySelectorAll('.mi:not(:disabled)')];
      const i = list.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus();
      else if (e.key === 'ArrowUp') list[(i <= 0 ? list.length : i) - 1]?.focus();
      else if (e.key === 'ArrowLeft' && depth) { pops.splice(depth).forEach(p => p.remove()); pops[depth - 1].querySelector('.mi.open')?.focus(); }
      else if (e.key === 'Escape') dismiss(true);
      else if (keys?.[e.key]) { dismiss(); keys[e.key](); }
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    $('layer').append(pop);
    pops.push(pop);
    return pop;
  };
  const pop = build(sections, 0);
  if (width) pop.style.width = width + 'px';
  if (isPoint) place(pop, anchor.x, anchor.y);
  else {
    const r = anchor.getBoundingClientRect();
    place(pop, align === 'end' ? r.right - pop.offsetWidth : r.left, side === 'top' ? r.top - pop.offsetHeight - 6 : r.bottom + 4);
  }
  pop.focus();
}
const groupItems = t => [
  ...S.groups.map(g => ({ label: g.name, checked: t.gid === g.id, run: () => moveTab(t, g.id) })),
  { label: 'No group', checked: !t.gid, run: () => moveTab(t, null) },
  { label: 'New group…', icon: 'plus', run: () => newGroup(t) }
];
const tabMenu = (anchor, t) => menu(anchor, [
  { items: [
    t.url && { label: 'Copy link', icon: 'clip', run: () => copyLink(t) },
    t.url && { label: marked(t) ? 'Remove bookmark' : 'Bookmark', icon: 'star', hint: 'Ctrl+D', run: () => bookmark(t) },
    t.url && { label: 'Duplicate', icon: 'stack', run: () => newTab({ url: t.url, gid: t.gid, priv: t.private, title: t.title }) },
    t.url && { label: t.muted ? 'Unmute tab' : 'Mute tab', icon: t.muted ? 'sound' : 'mute', run: () => toggleMute(t) },
    { label: 'Move to group', icon: 'folder', items: groupItems(t) }] },
  { items: [
    { label: 'Close tab', icon: 'close', hint: 'Ctrl+W', run: () => closeTab(t.id) },
    S.tabs.length > 1 && { label: 'Close other tabs', icon: 'trash', run: () => { activate(t.id); S.tabs.filter(x => x !== t).forEach(x => closeTab(x.id)); } }] }
]);
const groupMenu = (anchor, g) => menu(anchor, [
  { items: [
    { label: 'Rename…', icon: 'pencil', run: async () => {
      const name = (await ask({ title: 'Rename group', input: g.name, ok: 'Rename' }))?.trim();
      if (name) { g.name = name; refreshHome(); render(); save(); }
    } },
    { label: 'Ungroup tabs', icon: 'stack', run: () => dropGroup(g) }] },
  { items: [{ label: 'Close group', icon: 'trash', danger: true, run: async () => {
    const mine = S.tabs.filter(t => t.gid === g.id);
    if (mine.length && !await ask({ title: `Close “${g.name}”?`, body: `This closes ${mine.length} ${mine.length === 1 ? 'tab' : 'tabs'}.`, ok: 'Close group', danger: true })) return;
    dropGroup(g);
    mine.forEach(t => closeTab(t.id));
  } }] }
]);
let editTarget = null; // what had the keyboard before the burger menu took it
function edit(action) {
  const t = active();
  const field = editTarget?.isConnected && editTarget.matches('input, textarea') ? editTarget : !t.url && $('home').querySelector('textarea');
  if (field) { field.focus(); claudium.edit(action); }
  else if (t.ready) { t.view.focus(); t.view[action](); }
}
function appMenu(a) {
  const page = !!active().url;
  const cmd = (label, name, hint, disabled) => ({ label, hint, disabled, run: () => run(name) });
  const ed = (label, action, hint) => ({ label, hint, run: () => edit(action) });
  const r = a.getBoundingClientRect();
  menu({ x: r.left + 10, y: r.top + 10 }, [{ items: [
    { label: 'File', items: [cmd('New tab', 'new-tab', 'Ctrl+T'), cmd('New private tab', 'private-tab', 'Ctrl+Shift+N'), { label: 'New group…', run: () => newGroup() }, cmd('Open file…', 'open-file', 'Ctrl+O'), '-',
      cmd('Print…', 'print', 'Ctrl+P', !page), cmd('Settings', 'settings', 'Ctrl+,'), '-', cmd('Close tab', 'close-tab', 'Ctrl+W'), { label: 'Quit', run: () => claudium.window('close') }] },
    { label: 'Edit', items: [ed('Undo', 'undo', 'Ctrl+Z'), ed('Redo', 'redo', 'Ctrl+Y'), '-', ed('Cut', 'cut', 'Ctrl+X'), ed('Copy', 'copy', 'Ctrl+C'), ed('Paste', 'paste', 'Ctrl+V'), ed('Select all', 'selectAll', 'Ctrl+A'), '-',
      cmd('Find in page', 'find', 'Ctrl+F', !page)] },
    { label: 'View', items: [cmd('Reload', 'reload', 'Ctrl+R', !page), cmd('Reload without cache', 'hard-reload', 'Ctrl+Shift+R', !page), '-',
      { label: 'Sidebar', hint: 'Ctrl+B', checked: !S.settings.collapsed, run: () => run('sidebar') },
      { label: 'Page panel', checked: S.settings.panel, run: () => setting('panel', !S.settings.panel) },
      { label: 'Split view', checked: !!split, disabled: !page, run: toggleSplit }, '-',
      cmd('Zoom in', 'zoom-in', 'Ctrl++', !page), cmd('Zoom out', 'zoom-out', 'Ctrl+-', !page), cmd('Actual size', 'zoom-reset', 'Ctrl+0', !page), '-', cmd('Developer tools', 'devtools', 'F12', !page)] },
    { label: 'Go', items: [cmd('Back', 'back', 'Alt+←', !active().canBack), cmd('Forward', 'forward', 'Alt+→', !active().canFwd), '-', cmd('Next tab', 'next-tab', 'Ctrl+Tab'), cmd('Previous tab', 'prev-tab', 'Ctrl+Shift+Tab'),
      cmd('Reopen closed tab', 'reopen-tab', 'Ctrl+Shift+T', !closed.length), '-', cmd('Search', 'search', 'Ctrl+K'), { label: 'Bookmarks', run: () => settings('Bookmarks') }, cmd('History', 'history', 'Ctrl+H'), cmd('Downloads', 'downloads', 'Ctrl+J')] },
    { label: 'Help', items: [{ label: 'Keyboard shortcuts', run: () => settings('Shortcuts') }] }
  ] }], { cls: 'app' });
}
const mainMenu = a => menu(a, [
  { items: [
    { label: 'New tab', icon: 'plus', hint: 'Ctrl+T', run: () => run('new-tab') },
    { label: 'New private tab', icon: 'mask', hint: 'Ctrl+Shift+N', run: () => run('private-tab') },
    { label: 'New group…', icon: 'folder', run: () => newGroup() },
    { label: 'Open file…', icon: 'external', hint: 'Ctrl+O', run: openFile }] },
  { items: [
    { label: 'Reopen closed tab', icon: 'clock', hint: 'Ctrl+Shift+T', disabled: !closed.length, run: () => run('reopen-tab') },
    { label: 'Find in page', icon: 'search', hint: 'Ctrl+F', disabled: !active().url, run: () => run('find') },
    { label: 'Print…', icon: 'clip', hint: 'Ctrl+P', disabled: !active().url, run: () => run('print') }] },
  { items: [{ label: 'Settings', icon: 'gear', hint: 'Ctrl+,', run: () => settings('General') }] }
]);
const accountMenu = a => menu(a, [
  { header: 'Saved on this computer', items: [
    { label: 'Settings', icon: 'gear', hint: 'Ctrl+,', run: () => settings('General') },
    { label: 'Memory use', icon: 'gauge', run: () => setting('panel', true) },
    { label: 'Search engine', icon: 'globe', items: ENGINES.map(([name]) => ({ label: name, checked: S.settings.engine === name, run: () => setting('engine', name) })) },
    { label: 'Keyboard shortcuts', icon: 'keyboard', run: () => settings('Shortcuts') }] },
  { items: [
    { label: 'New private tab', icon: 'mask', hint: 'Ctrl+Shift+N', run: () => run('private-tab') },
    { label: 'Clear browsing data…', icon: 'trash', run: clearAll }] },
  { items: [{ label: 'Quit', icon: 'exit', run: () => claudium.window('close') }] }
], { side: 'top', width: 272 });
function engineMenu(anchor, align) {
  const item = ([name], i) => ({ label: name, checked: S.settings.engine === name, hint: i < 4 && S.settings.engine !== name ? String(i + 1) : null, run: () => setting('engine', name) });
  const keys = Object.fromEntries(ENGINES.slice(0, 4).map(([name], i) => [i + 1, () => setting('engine', name)]));
  menu(anchor, [{ items: ENGINES.slice(0, 4).map(item) }, { items: [{ label: 'More engines', items: ENGINES.slice(4).map(e => item(e, 9)) }] }], { align, width: 230, keys });
}
function pageMenu(t, p) {
  const v = t.view;
  const sel = p.selectionText?.trim();
  const web = u => /^https?:/.test(u || '');
  const open = (url, priv) => newTab({ url, gid: t.gid, priv: priv || t.private, background: !priv });
  menu({ x: p.x, y: p.y }, [ // params are already window coordinates
    { items: web(p.linkURL) ? [
      { label: 'Open link in new tab', icon: 'plus', run: () => open(p.linkURL) },
      { label: 'Open link in private tab', icon: 'mask', run: () => open(p.linkURL, true) },
      { label: 'Copy link', icon: 'clip', run: () => claudium.copy(p.linkURL) }] : [] },
    { items: p.mediaType === 'image' ? [
      web(p.srcURL) && { label: 'Open image in new tab', icon: 'external', run: () => open(p.srcURL) },
      { label: 'Save image…', icon: 'download', run: () => v.downloadURL(p.srcURL) }] : [] },
    { items: p.isEditable ? [
      { label: 'Cut', hint: 'Ctrl+X', disabled: !p.editFlags.canCut, run: () => v.cut() },
      { label: 'Copy', hint: 'Ctrl+C', disabled: !p.editFlags.canCopy, run: () => v.copy() },
      { label: 'Paste', hint: 'Ctrl+V', disabled: !p.editFlags.canPaste, run: () => v.paste() },
      { label: 'Select all', hint: 'Ctrl+A', run: () => v.selectAll() }]
      : sel ? [
        { label: 'Copy', icon: 'clip', hint: 'Ctrl+C', run: () => v.copy() },
        { label: `Search ${S.settings.engine} for “${sel.length > 24 ? sel.slice(0, 24) + '…' : sel}”`, icon: 'search', run: () => open(engineUrl().replace('%s', encodeURIComponent(sel))) }] : [] },
    { items: [
      { label: 'Back', icon: 'back', hint: 'Alt+←', disabled: !t.canBack, run: () => v.goBack() },
      { label: 'Forward', icon: 'forward', hint: 'Alt+→', disabled: !t.canFwd, run: () => v.goForward() },
      { label: 'Reload', icon: 'reload', hint: 'Ctrl+R', run: () => reload(t) }] },
    { items: [{ label: 'Inspect', icon: 'code', run: () => { const r = v.getBoundingClientRect(); v.inspectElement(Math.round(p.x - r.left), Math.round(p.y - r.top)); } }] }
  ]);
}

/* ---------- small dialogs ---------- */
// Resolves to the text (or true) on OK, false when a named refusal such as Block is pressed, null when dismissed.
function ask({ title, body, input, placeholder = '', ok, cancel, danger }) {
  closeMenu();
  return new Promise(resolve => {
    const done = v => { scrim.remove(); resolve(v); };
    const field = input !== undefined && h('input', { class: 'input', value: input, placeholder, spellcheck: false, ariaLabel: title });
    const yes = () => done(field ? field.value : true);
    const scrim = h('div', { class: 'scrim', onkeydown: e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.stopPropagation(); done(null); }
      if (e.key === 'Enter' && e.target === field) yes();
    } }, h('div', { class: 'ask', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h3', {}, title), body && h('p', {}, body), field,
      h('footer', {}, h('button', { class: 'btn', onclick: () => done(cancel ? false : null) }, cancel || 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'brand'), onclick: yes }, ok))));
    $('layer').append(scrim);
    if (field) { field.focus(); field.select(); } else scrim.querySelector('.btn').focus();
  });
}
let toastTimer;
function toast(text, mood) {
  $('toast').replaceChildren(...(mood ? [clawd(mood, { scale: 2 })] : []), text);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2200);
}
async function clearAll() {
  if (!await ask({ title: 'Clear browsing data?', body: 'This deletes history, cookies, site data and cache on this computer, and signs you out of sites. Bookmarks and open tabs stay. It can’t be undone.', ok: 'Clear data', danger: true })) return;
  S.history = [];
  await claudium.clearData();
  toast('Browsing data cleared');
  redrawSettings();
  save();
}

/* ---------- suggestions: bookmarks and history only, nothing is sent while typing ---------- */
function matches(q, n) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Map();
  for (const [list, weight] of [[S.bookmarks, 5], [S.history, 1]]) for (const e of list) {
    const hit = seen.get(e.url);
    if (hit) { hit.score += weight; continue; }
    const text = (e.title + ' ' + e.url).toLowerCase();
    if (words.every(w => text.includes(w))) seen.set(e.url, { ...e, score: weight, star: weight > 1 });
  }
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, n);
}
const entryRow = (e, onclick, selected) => h('button', { class: 'mi' + (selected ? ' sel' : ''), tabIndex: -1, onmousedown: ev => ev.preventDefault(), onclick },
  svg(e.icon || (e.star ? 'star' : 'clock')), h('span', { class: 'ell' }, e.title || e.url), h('span', { class: 'u ell' }, hostOf(e.url)));
function suggest(input, host, submit) {
  let box, list = [], sel = -1;
  const hide = () => { box?.remove(); box = null; list = []; sel = -1; };
  const draw = () => {
    box?.remove();
    box = list.length ? h('div', { class: 'suggest' }, list.map((e, i) => entryRow(e, () => { hide(); submit(e.url); }, i === sel))) : null;
    if (box) host.append(box);
  };
  input.addEventListener('input', () => { sel = -1; list = input.value.trim() ? matches(input.value, 6) : []; draw(); });
  input.addEventListener('blur', hide);
  input.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return; // IME still composing
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = sel >= 0 ? list[sel].url : input.value;
      if (v.trim()) { hide(); submit(v); }
    } else if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = list.length + 1; // the extra slot is "nothing selected"
      sel = (sel + 1 + (e.key === 'ArrowDown' ? 1 : n - 1)) % n - 1;
      draw();
    } else if (e.key === 'Escape' && box) { e.stopImmediatePropagation(); hide(); }
  });
}

/* ---------- new tab page ---------- */
const refreshHome = () => { $('home').dataset.tab = ''; layout(); };
function renderHome() {
  const t = active();
  const home = $('home');
  home.dataset.tab = t.id;
  const group = S.groups.find(g => g.id === t.gid);
  const area = h('textarea', { rows: 2, placeholder: 'Search or enter an address', spellcheck: false, value: t.draft || '', ariaLabel: 'Search or enter an address' });
  const send = ib('enter', 'Go', () => openText(area.value, t), 'send');
  const size = () => {
    t.draft = area.value;
    send.hidden = !area.value.trim();
    area.style.height = 'auto';
    area.style.height = Math.min(area.scrollHeight, 160) + 'px';
  };
  area.addEventListener('input', size);
  const pet = S.settings.mascot && livePet(area, t.private);
  const pill = (name, text, label, open) => h('button', { class: 'pill', title: label, onclick: e => open(e.currentTarget) }, svg(name, 16), text, h('span', { class: 'chv' }, svg('chev', 14)));
  const setPrivate = on => { t.private = on; refreshHome(); render(); home.querySelector('textarea').focus(); };
  const composer = h('div', { class: 'composer', onmousedown: e => { if (e.target === composer) { e.preventDefault(); area.focus(); } } }, area,
    h('div', { class: 'tools' },
      ib('plus', 'Add', e => menu(e.currentTarget, [{ items: [
        { label: 'Open file…', icon: 'folder', hint: 'Ctrl+O', run: openFile },
        { label: 'Bookmarks', icon: 'stack', run: () => settings('Bookmarks') },
        { label: 'History', icon: 'library', hint: 'Ctrl+H', run: () => settings('History') }] }])),
      h('span', { class: 'grow' }),
      ib('clip', 'Paste and go', async () => { const s = await claudium.paste(); if (s.trim()) openText(s, t); else toast('The clipboard has no text'); }),
      send));
  home.replaceChildren(h('h1', {}, `What’s up next, ${S.settings.name}?`),
    h('div', { class: 'cwrap' }, pet, composer,
      h('div', { class: 'under' },
        pill('pencil', group ? group.name : 'No group', 'Tab group', a => menu(a, [{ header: 'Open in', items: groupItems(t) }])),
        pill(t.private ? 'mask' : 'laptop', t.private ? 'Private' : 'Standard', 'Browsing mode', a => menu(a, [{ items: [
          { label: 'Standard', icon: 'laptop', checked: !t.private, run: () => setPrivate(false) },
          { label: 'Private', icon: 'mask', checked: t.private, run: () => setPrivate(true) }] }])),
        h('span', { class: 'grow' }),
        h('button', { class: 'pill', title: 'Search engine', onclick: e => engineMenu(e.currentTarget, 'end') },
          S.settings.engine, h('span', { class: 'muted' }, 'Search'), t.private && h('span', { class: 'purple' }, '· Private'), h('span', { class: 'chv' }, svg('chev', 14))))));
  suggest(area, composer, v => openText(v, t));
  size();
}
// He waves hello, types along with you, finds things to do, dozes off when nothing happens, and cheers when clicked.
function livePet(area, shades) {
  const pet = clawd('idle', { shades });
  let last = Date.now(), next = last + 9000;
  pet.fun = true;
  const wake = () => { last = Date.now(); pet.rest('idle'); };
  pet.title = 'Clawd';
  pet.play('wave', 2);
  pet.addEventListener('click', () => { wake(); pet.play('cheer', 2); });
  area.addEventListener('input', () => { wake(); pet.play('type', 1.5); });
  const timer = setInterval(() => {
    if (!pet.isConnected) return clearInterval(timer);
    const now = Date.now();
    if (now - last > 180000) pet.rest('sleep');
    else if (!pet.busy) return; // GIFs pace themselves
    else if (pet.busy()) next = now + 10000 + Math.random() * 10000;
    else if (now > next) {
      const [mood, seconds] = [['coffee', 8], ['dance', 6], ['stretch', 2], ['wave', 2]][Math.floor(Math.random() * 4)];
      pet.play(mood, seconds);
    }
  }, 1000);
  return pet;
}
function setting(key, value) {
  S.settings[key] = value;
  refreshHome();
  redrawSettings();
  render();
  save();
}

/* ---------- window chrome ---------- */
const R = {};
function buildChrome() {
  R.back = ib('back', 'Back (Alt+Left)', () => run('back'));
  R.fwd = ib('forward', 'Forward (Alt+Right)', () => run('forward'));
  R.page = h('button', { icon: 'chat', title: 'Page', ariaLabel: 'Page', onclick: () => { if (active().dev) devtools(); } });
  R.dev = h('button', { icon: 'code', title: 'Developer tools (Ctrl+Shift+I)', ariaLabel: 'Developer tools', onclick: () => { if (!active().dev) devtools(); } });
  const burger = ib('menu', 'Menu', e => appMenu(e.currentTarget));
  burger.addEventListener('mousedown', () => { editTarget = document.activeElement; });
  $('railLeft').append(burger, ib('sidebar', 'Toggle sidebar (Ctrl+B)', () => run('sidebar')),
    R.back, R.fwd, h('div', { class: 'seg' }, R.page, R.dev));

  R.title = h('span', { id: 'title', class: 'ell' });
  R.reload = ib('reload', 'Reload (Ctrl+R)', () => active().loading ? active().view.stop() : reload(active()), '', 16);
  R.site = h('button', { class: 'site', onclick: () => setting('panel', !S.settings.panel) });
  R.input = h('input', { spellcheck: false, ariaLabel: 'Address' });
  R.shown = h('div', { class: 'shown ell' });
  const address = h('div', { id: 'address' }, R.site, h('div', { class: 'field' }, R.input, R.shown));
  R.input.addEventListener('focus', () => { R.input.value = active().url ?? ''; R.input.select(); });
  suggest(R.input, address, v => { R.input.blur(); openText(v); });
  R.input.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.isComposing) { R.input.blur(); active().view?.focus(); } });
  R.share = ib('share', 'Copy link', () => copyLink(active()));
  R.panel = ib('list', 'Page panel', () => setting('panel', !S.settings.panel));
  R.split = ib('split', 'Split view', toggleSplit);
  const win = (name, label, action, cls = '') => h('button', { class: 'wb ' + cls, icon: name, title: label, ariaLabel: label, onclick: () => claudium.window(action) });
  const max = win('max', 'Maximize', 'maximize');
  claudium.on('maximized', on => { max.innerHTML = icon(on ? 'restore' : 'max'); max.title = max.ariaLabel = on ? 'Restore' : 'Maximize'; });
  $('railMain').append(R.title, ib('dots', 'Tab options', e => tabMenu(e.currentTarget, active()), '', 16), R.reload, address,
    R.share, R.panel, R.split, win('min', 'Minimize', 'minimize'), max, win('close', 'Close', 'close', 'x'));

  const nav = (name, label, onclick, badge) => h('button', { class: 'row', onclick }, svg(name), label, badge);
  R.marks = h('span', { class: 'badge' });
  $('nav').append(
    nav('plus', 'New', () => run('new-tab')), nav('search', 'Search', () => run('search')),
    nav('stack', 'Bookmarks', () => settings('Bookmarks'), R.marks), nav('library', 'History', () => settings('History')),
    nav('download', 'Downloads', () => settings('Downloads')), nav('dots', 'More', e => mainMenu(e.currentTarget)));

  R.name = h('span', { class: 'ell' });
  R.avatar = h('span', { class: 'avatar' });
  R.ring = h('button', { class: 'ring', onclick: () => setting('panel', !S.settings.panel) });
  $('foot').append(h('button', { class: 'acct', ariaLabel: 'Profile menu', onclick: e => accountMenu(e.currentTarget) },
    R.avatar, R.name, h('span', { class: 'muted grow' }, '· Local'), h('span', { class: 'muted' }, svg('chev', 14))), R.ring);

  const find = h('input', { placeholder: 'Find in page', ariaLabel: 'Find in page' });
  const count = h('span', { class: 'n' });
  const seek = (forward, fresh) => {
    const v = active().view;
    if (find.value) v.findInPage(find.value, { forward, findNext: fresh });
    else { v.stopFindInPage('clearSelection'); count.textContent = ''; }
  };
  find.addEventListener('input', () => seek(true, true));
  find.addEventListener('keydown', e => {
    if (e.key === 'Enter') seek(!e.shiftKey, false);
    if (e.key === 'Escape') { hideFind(); active().view.focus(); }
  });
  $('find').append(find, count, ib('chev', 'Next match', () => seek(true, false), '', 16), ib('close', 'Close', hideFind, '', 16));
}
function hideFind() {
  if ($('find').hidden) return;
  $('find').hidden = true;
  if (active()?.ready) active().view.stopFindInPage('clearSelection');
}

/* ---------- rendering ---------- */
let queued = false;
function render() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; renderGroups(); renderRail(); renderPanel(); });
}
function dropzone(el, fn) {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', e => {
    e.preventDefault();
    el.classList.remove('drop');
    const t = tabById(e.dataTransfer.getData('text/plain'));
    if (t) fn(t);
  });
}
let groupsKey = '';
function renderGroups() {
  const list = [...S.groups, { id: null, name: 'No group' }];
  const key = JSON.stringify([S.active, list, S.tabs.map(t => [t.id, t.gid, titleOf(t), t.loading, t.unread, t.audio, t.muted, t.private])]);
  if (key === groupsKey) return; // unrelated updates must not rebuild rows mid-click
  groupsKey = key;
  $('groups').replaceChildren(...list.flatMap(g => {
    const mine = S.tabs.filter(t => t.gid === g.id);
    if (g.id === null && !mine.length) return [];
    const head = h('div', { class: 'ghead' + (g.shut ? ' shut' : '') },
      h('button', { class: 'name', 'aria-expanded': String(!g.shut), onclick: () => { if (g.id) { g.shut = !g.shut; render(); save(); } } },
        h('span', { class: 'ell' }, g.name), g.id && svg('chev', 14)),
      h('span', { class: 'tools' }, g.id && ib('filter', 'Group options', e => groupMenu(e.currentTarget, g)), ib('plus', 'New tab here', () => newTab({ gid: g.id }))));
    dropzone(head, t => moveTab(t, g.id));
    return [head, ...(g.shut ? [] : mine.map(t => tabRow(t)))];
  }));
}
function tabRow(t) {
  const el = h('div', { class: 'row tab' + (t.id === S.active ? ' on' : ''), tabIndex: 0, role: 'button', title: titleOf(t), draggable: true,
    onclick: () => activate(t.id),
    onauxclick: e => { if (e.button === 1) closeTab(t.id); },
    onkeydown: e => {
      if (e.target !== el) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(t.id); }
      if (e.key === 'Delete') closeTab(t.id);
    },
    oncontextmenu: e => { e.preventDefault(); tabMenu({ x: e.clientX, y: e.clientY }, t); },
    ondragstart: e => e.dataTransfer.setData('text/plain', t.id) },
    h('span', { class: 'ttl' }, titleOf(t)),
    (t.audio || t.muted) && h('span', { class: 'mark muted' }, svg(t.muted ? 'mute' : 'sound', 15)),
    t.private && h('span', { class: 'mark muted' }, svg('mask', 15)),
    t.loading ? h('span', { class: 'mark dot load' }) : t.unread && h('span', { class: 'mark dot' }),
    h('button', { class: 'more', ariaLabel: 'Tab options', icon: 'dots', size: 16, onclick: e => { e.stopPropagation(); tabMenu(e.currentTarget, t); } }));
  dropzone(el, dragged => moveTab(dragged, t.gid, t));
  return el;
}
function siteState(t) {
  if (!t.url) return ['search', 'Search or enter an address'];
  if (t.error) return ['warn', 'Page did not load'];
  if (t.url.startsWith('https:')) return ['lock', 'Connection is encrypted'];
  if (t.url.startsWith('file:')) return ['folder', 'File on this computer'];
  return ['warn', 'Connection is not encrypted'];
}
function swapIcon(el, name, size, label) {
  if (el.dataset.icon !== name) { el.dataset.icon = name; el.innerHTML = icon(name, size); }
  el.title = el.ariaLabel = label;
}
function renderRail() {
  const t = active();
  const u = t.url && parse(t.url);
  document.title = `${titleOf(t)} - Claudium`;
  document.body.classList.toggle('collapsed', S.settings.collapsed);
  R.title.textContent = R.title.title = titleOf(t);
  R.back.disabled = !t.canBack;
  R.fwd.disabled = !t.canFwd;
  R.page.classList.toggle('on', !t.dev);
  R.dev.classList.toggle('on', !!t.dev);
  R.dev.disabled = R.reload.disabled = R.share.disabled = !t.url;
  swapIcon(R.reload, t.loading ? 'close' : 'reload', 16, t.loading ? 'Stop' : 'Reload (Ctrl+R)');
  const [name, label] = siteState(t);
  swapIcon(R.site, name, 14, label);
  R.site.classList.toggle('bad', name === 'warn');
  if (!u) R.shown.replaceChildren('Search or enter an address');
  else if (u.protocol === 'file:') R.shown.replaceChildren(h('b', {}, u.pathname.slice(1)));
  else R.shown.replaceChildren(h('b', {}, u.host), u.pathname.replace(/^\/$/, '') + u.search + u.hash);
  R.panel.classList.toggle('on', S.settings.panel);
  R.split.classList.toggle('on', !!split);
  $('progress').hidden = !t.loading;
  R.marks.hidden = !S.bookmarks.length;
  R.marks.textContent = S.bookmarks.length;
  R.name.textContent = S.settings.name;
  R.avatar.textContent = S.settings.name[0].toUpperCase();
}
const toggle = (on, label, onclick, cls = '') => h('button', { class: 'toggle ' + cls, role: 'switch', 'aria-checked': String(!!on), 'aria-label': label, onclick });
const bytes = n => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.round(n / 1e3) + ' KB';
const since = ms => { const m = Math.floor(ms / 6e4); return m < 1 ? Math.floor(ms / 1e3) + 's' : m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'; };
const downState = d => d.status === 'completed' ? bytes(d.got) : d.status === 'cancelled' ? 'Cancelled' : d.status === 'interrupted' ? 'Failed' : d.total ? Math.floor(d.got / d.total * 100) + '%' : bytes(d.got);
const downAction = d => d.status === 'completed' ? h('button', { class: 'link', onclick: () => claudium.downloadAction(d.id, 'show') }, 'Show')
  : d.status === 'progressing' ? h('button', { class: 'amber', onclick: () => claudium.downloadAction(d.id, 'cancel') }, 'Cancel')
  : h('span', { class: 'amber' }, downState(d));

let panelKey = '';
function renderPanel() {
  const p = $('panel');
  p.hidden = !S.settings.panel;
  if (p.hidden) return;
  const t = active();
  const m = lastMetrics;
  const recent = [...downloads.values()].reverse().slice(0, 5);
  const running = since(Date.now() - started);
  const loaded = S.tabs.filter(x => x.view).length;
  const key = JSON.stringify([t.id, t.url, t.error, t.muted, marked(t), m, S.tabs.length, loaded, visited, recent, running]);
  if (key === panelKey) return;
  panelKey = key;
  const [siteIcon, siteLabel] = siteState(t);
  const pr = (name, text, onclick) => h('button', { class: 'pr', onclick }, svg(name), h('span', { class: 'lbl ell grow' }, text));
  const meter = (name, value, total, note) => {
    const pct = Math.min(100, Math.round(value / total * 100)) + '%';
    const bar = h('i');
    bar.style.width = pct;
    return h('div', { class: 'meter' }, h('div', {}, h('span', {}, name), h('span', {}, pct)), h('div', { class: 'bar' }, bar), h('div', { class: 'muted' }, note));
  };
  const kv = (a, b) => h('div', { class: 'kv' }, h('span', {}, a), h('span', {}, b));
  const top = p.scrollTop;
  p.replaceChildren(
    h('h4', {}, 'Page'),
    ...(t.url ? [
      h('div', { class: 'pr', title: siteLabel }, svg(siteIcon), h('span', { class: 'ell grow' }, hostOf(t.url)), h('button', { class: 'link', onclick: () => bookmark(t) }, marked(t) ? 'Saved' : 'Save')),
      pr('folder', 'Move to group…', e => menu(e.currentTarget, [{ items: groupItems(t) }])),
      pr('search', 'Find in page', () => run('find')),
      h('div', { class: 'pr' }, svg('sound'), h('span', { class: 'grow' }, 'Mute tab'), toggle(t.muted, 'Mute tab', () => toggleMute(t), 's'))
    ] : [pr('folder', 'Open file…', openFile), pr('stack', 'Bookmarks', () => settings('Bookmarks')), pr('clock', 'Reopen closed tab', () => run('reopen-tab'))]),
    h('hr'),
    h('h4', {}, 'Memory'),
    ...(m ? [meter('Claudium', m.app, m.total, `${bytes(m.app)} with ${loaded} ${loaded === 1 ? 'page' : 'pages'} loaded`),
      meter('Computer · all apps', m.total - m.free, m.total, `${bytes(m.free)} free`)] : []),
    h('div', { class: 'sub' }, 'This session'),
    ...(m?.tab && t.url ? [kv('This tab', bytes(m.tab))] : []),
    kv('Tabs open', S.tabs.length), kv('Pages visited', visited), kv('Running', running),
    h('hr'),
    h('h4', {}, 'Downloads'),
    ...(recent.length ? recent.map(d => h('div', { class: 'pr', title: d.name }, h('span', { class: 'tile' }, (d.name[0] || '?').toUpperCase()),
      h('span', { class: 'ell grow' }, d.name), d.status === 'progressing' && h('span', { class: 'muted' }, downState(d)), downAction(d)))
      : [h('div', { class: 'muted' }, 'Nothing downloaded yet')]));
  p.scrollTop = top;
}
async function poll() {
  if (!document.hidden) {
    const m = lastMetrics = await claudium.metrics(active()?.wcid);
    const used = 1 - m.free / m.total;
    const c = 2 * Math.PI * 6;
    R.ring.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke-width="2"><circle cx="8" cy="8" r="6" stroke="#404040"/><circle cx="8" cy="8" r="6" stroke="#fbb315" stroke-dasharray="${used * c} ${c}"/></svg>`;
    R.ring.title = R.ring.ariaLabel = `Computer memory ${Math.round(used * 100)}% used`;
    renderPanel();
  }
  setTimeout(poll, 3000);
}

/* ---------- search palette ---------- */
function palette() {
  if (document.querySelector('.palette')) return;
  let sel = 0, rows = [];
  const input = h('input', { placeholder: 'Search tabs, bookmarks and history', spellcheck: false });
  const list = h('div', { class: 'scroll' });
  const close = () => scrim.remove();
  const draw = () => {
    const q = input.value.trim();
    const low = q.toLowerCase();
    rows = [
      ...ordered().filter(t => (titleOf(t) + ' ' + (t.url || '')).toLowerCase().includes(low)).slice(0, 8)
        .map(t => [{ title: titleOf(t), url: t.url || '', icon: 'laptop' }, () => activate(t.id)]),
      ...matches(q, 12).map(e => [e, () => newTab({ url: e.url, title: e.title })]),
      ...(q ? [[{ title: `Open or search “${q}”`, url: '', icon: 'search' }, () => newTab({ url: toUrl(q, engineUrl()) })]] : [])];
    sel = Math.max(0, Math.min(sel, rows.length - 1));
    list.replaceChildren(...rows.map(([e, fn], i) => entryRow(e, () => { close(); fn(); }, i === sel)));
    list.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  const scrim = h('div', { class: 'scrim', onmousedown: e => { if (e.target === scrim) close(); }, onkeydown: e => {
    if (e.isComposing) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') { sel++; draw(); }
    else if (e.key === 'ArrowUp') { sel--; draw(); }
    else if (e.key === 'Enter' && rows[sel]) { close(); rows[sel][1](); }
    else return;
    e.preventDefault();
  } }, h('div', { class: 'palette', role: 'dialog', 'aria-label': 'Search' }, h('label', {}, svg('search'), input), list));
  $('layer').append(scrim);
  draw();
  input.focus();
}

/* ---------- settings ---------- */
const SHORTCUTS = [
  ['New tab', 'Ctrl+T'], ['New private tab', 'Ctrl+Shift+N'], ['Close tab', 'Ctrl+W'], ['Reopen closed tab', 'Ctrl+Shift+T'],
  ['Next or previous tab', 'Ctrl+Tab, Ctrl+Shift+Tab'], ['Go to tab 1 to 8, or the last one', 'Ctrl+1 to Ctrl+9'], ['Focus the address bar', 'Ctrl+L'],
  ['Search tabs, bookmarks and history', 'Ctrl+K'], ['Find in page', 'Ctrl+F'], ['Bookmark page', 'Ctrl+D'], ['Back, forward', 'Alt+Left, Alt+Right'],
  ['Reload', 'Ctrl+R or F5'], ['Reload without cache', 'Ctrl+Shift+R'], ['Zoom in, out, reset', 'Ctrl+Plus, Ctrl+Minus, Ctrl+0'], ['Toggle sidebar', 'Ctrl+B'],
  ['History', 'Ctrl+H'], ['Downloads', 'Ctrl+J'], ['Print', 'Ctrl+P'], ['Open file', 'Ctrl+O'], ['Settings', 'Ctrl+,'], ['Developer tools', 'Ctrl+Shift+I or F12']
];
const PERMS = { geolocation: 'location', audio: 'microphone', video: 'camera', 'audio+video': 'camera and microphone', 'clipboard-read': 'clipboard', 'display-capture': 'screen capture', midi: 'MIDI devices', midiSysex: 'MIDI devices' };
const permName = k => PERMS[k] || k;
const set = (title, desc, control, badge) => h('div', { class: 'set' },
  h('div', { class: 'grow' }, h('div', {}, title, badge && h('span', { class: 'chip' }, badge)), desc && h('p', {}, desc)), control);
const boolSet = (key, title, desc) => set(title, desc, toggle(S.settings[key], title, () => setting(key, !S.settings[key])));
const entry = (e, note, remove) => h('div', { class: 'entry' },
  h('button', { class: 'open', title: e.url, onclick: () => { closeSettings(); newTab({ url: e.url, title: e.title }); } },
    h('span', { class: 'ell' }, e.title || e.url), h('span', { class: 'u ell' }, hostOf(e.url))),
  note && h('span', { class: 'kbd' }, note), ib('close', 'Remove', remove, '', 14));
const filterBy = (list, q) => q ? list.filter(e => (e.title + ' ' + e.url).toLowerCase().includes(q)) : list;
const empty = text => h('div', { class: 'empty' }, text);
const PAGES = {
  General: ['gear', () => [
    h('h3', {}, 'Your setup'),
    set('Name', 'Used in the new tab greeting.', h('input', { class: 'input', value: S.settings.name, maxLength: 40, ariaLabel: 'Name', onchange: e => setting('name', e.target.value.trim() || S.settings.name) }), 'Local only'),
    boolSet('restore', 'Restore tabs', 'Open the tabs from last time when Claudium starts. Pages load when you select them.'),
    h('h3', {}, 'New tab'),
    set('Search engine', 'Used for anything typed that isn’t an address.', h('button', { class: 'select', onclick: e => engineMenu(e.currentTarget) }, S.settings.engine, svg('chev', 14))),
    boolSet('mascot', 'Show the little guy', 'Clawd sits on the search box and reacts to what you do.'),
    boolSet('panel', 'Page panel', 'Show page details, memory and downloads on the right.')]],
  Privacy: ['shield', () => [
    h('h3', {}, 'Browsing data'),
    boolSet('history', 'Save history', 'Private tabs are never saved.'),
    set('Keep cookies', 'Until quit also clears site data and cache, and signs you out of sites.', h('div', { class: 'seg' },
      [['keep', 'Until I clear them'], ['session', 'Until quit']].map(([k, label]) => h('button', { class: S.settings.cookies === k ? 'on' : '', onclick: () => setting('cookies', k) }, label)))),
    set('Clear browsing data', 'History, cookies, site data and cache.', h('button', { class: 'btn', onclick: clearAll }, 'Clear…')),
    h('h3', {}, 'Site permissions'),
    ...(Object.keys(sitePerms).length ? Object.entries(sitePerms).map(([origin, p]) =>
      set(origin, Object.entries(p).map(([k, v]) => `${permName(k)}: ${v === 'allow' ? 'allowed' : 'blocked'}`).join(', '),
        h('button', { class: 'btn', onclick: async () => { await claudium.forget(origin); sitePerms = await claudium.perms(); redrawSettings(); } }, 'Reset')))
      : [empty('Sites you allow or block will be listed here.')])]],
  Bookmarks: ['stack', q => {
    const list = filterBy(S.bookmarks, q);
    return [h('h3', {}, 'Bookmarks'), ...(list.length
      ? list.map(b => entry(b, null, () => { S.bookmarks.splice(S.bookmarks.indexOf(b), 1); redrawSettings(); render(); save(); }))
      : [empty(q ? 'No matching bookmarks.' : 'Press Ctrl+D on a page to save it here.')])];
  }],
  History: ['library', q => {
    const list = filterBy(S.history, q).slice(0, 300); // newest 300; search reaches the rest
    if (!list.length) return [h('h3', {}, 'History'), empty(q ? 'No matching pages.' : 'Pages you visit will be listed here.')];
    let day;
    return list.flatMap(e => {
      const d = new Date(e.at);
      const name = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
      const row = entry(e, d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), () => { S.history.splice(S.history.indexOf(e), 1); redrawSettings(); save(); });
      return name === day ? [row] : [h('h3', {}, day = name), row];
    });
  }],
  Downloads: ['download', () => [h('h3', {}, 'Downloads'), ...(downloads.size
    ? [...downloads.values()].reverse().map(d => set(d.name, downState(d), downAction(d)))
    : [empty('Files you download in this session will be listed here.')])]],
  Shortcuts: ['keyboard', () => [h('h3', {}, 'Keyboard shortcuts'), ...SHORTCUTS.map(([a, b]) => h('div', { class: 'entry' }, h('span', { class: 'grow' }, a), h('span', { class: 'kbd' }, b)))]]
};
let redrawSettings = () => {}, closeSettings = () => {};
async function settings(page) {
  closeMenu();
  closeSettings();
  sitePerms = await claudium.perms();
  const search = h('input', { placeholder: 'Search', spellcheck: false, oninput: () => redrawSettings() });
  const list = h('div');
  const main = h('div', { class: 'dmain scroll' });
  const pick = name => { page = name; search.value = ''; redrawSettings(); main.scrollTop = 0; };
  redrawSettings = () => {
    const q = search.value.trim().toLowerCase();
    const top = main.scrollTop;
    list.replaceChildren(...Object.entries(PAGES).flatMap(([name, [ic]]) => [
      ...(['Bookmarks', 'Shortcuts'].includes(name) ? [h('hr')] : []),
      h('button', { class: 'row' + (name === page ? ' on' : ''), onclick: () => pick(name) }, svg(ic), name)]));
    let body = PAGES[page][1](q);
    if (q && !['Bookmarks', 'History'].includes(page)) { // elsewhere the box searches every setting
      body = ['General', 'Privacy', 'Shortcuts'].flatMap(n => PAGES[n][1]('')).filter(el => el.matches('.set, .entry') && el.textContent.toLowerCase().includes(q));
      if (!body.length) body = [empty('No matching settings.')];
    }
    main.replaceChildren(...body);
    main.scrollTop = top;
  };
  closeSettings = () => { scrim.remove(); redrawSettings = closeSettings = () => {}; };
  const scrim = h('div', { class: 'scrim', onmousedown: e => { if (e.target === scrim) closeSettings(); }, onkeydown: e => { if (e.key === 'Escape') closeSettings(); } },
    h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Settings' },
      h('header', {}, 'Settings', ib('close', 'Close', () => closeSettings())),
      h('div', {}, h('div', { class: 'dnav' }, h('label', {}, svg('search', 16), search), list), main)));
  $('layer').append(scrim);
  redrawSettings();
  search.focus();
}

/* ---------- commands ---------- */
function zoom(step) {
  const t = active();
  if (!t.ready) return;
  const z = step ? Math.max(-6, Math.min(8, t.view.getZoomLevel() + step)) : 0;
  t.view.setZoomLevel(z);
  toast(`Zoom ${Math.round(1.2 ** z * 100)}%`);
}
function cycle(step) { const o = ordered(); activate(o[(o.indexOf(active()) + step + o.length) % o.length].id); }
const COMMANDS = {
  'new-tab': () => newTab(),
  'private-tab': () => newTab({ priv: true }),
  'close-tab': () => closeTab(S.active),
  'reopen-tab': () => { const c = closed.pop(); if (c) newTab({ ...c, gid: S.groups.some(g => g.id === c.gid) ? c.gid : null }); else toast('No closed tabs'); },
  'next-tab': () => cycle(1),
  'prev-tab': () => cycle(-1),
  address: () => { const el = active().url ? R.input : $('home').querySelector('textarea'); window.focus(); el.focus(); el.select(); },
  search: palette,
  bookmark: () => bookmark(active()),
  reload: () => reload(active()),
  'hard-reload': () => reload(active(), true),
  find: () => { if (!active().ready) return; $('find').hidden = false; const i = $('find').querySelector('input'); window.focus(); i.focus(); i.select(); },
  back: () => { const t = active(); if (t.canBack) t.view.goBack(); },
  forward: () => { const t = active(); if (t.canFwd) t.view.goForward(); },
  settings: () => settings('General'),
  history: () => settings('History'),
  downloads: () => settings('Downloads'),
  sidebar: () => setting('collapsed', !S.settings.collapsed),
  print: () => { if (active().ready) active().view.print().catch(() => {}); }, // rejects when the print dialog is cancelled
  devtools,
  'open-file': openFile,
  'zoom-in': () => zoom(0.5),
  'zoom-out': () => zoom(-0.5),
  'zoom-reset': () => zoom(0)
};
function run(name) {
  if (document.querySelector('.ask')) return; // answer the open question first
  closeMenu();
  closeSettings();
  document.querySelector('.palette')?.parentElement.remove();
  const n = /^tab-(\d)$/.exec(name)?.[1];
  if (!n) return COMMANDS[name]();
  const t = n === '9' ? ordered().at(-1) : ordered()[n - 1];
  if (t) activate(t.id);
}

/* ---------- start ---------- */
claudium.on('command', run);
claudium.on('open-tab', ({ url, background, from }) => {
  const src = S.tabs.find(t => t.wcid === from);
  newTab({ url, gid: src?.gid ?? null, priv: !!src?.private, background });
});
claudium.on('download', d => {
  downloads.set(d.id, d);
  if (d.status === 'completed') toast(`Downloaded ${d.name}`, 'party');
  redrawSettings();
  render();
});
claudium.on('ask', async ({ id, origin, permission, target }) => {
  const external = permission === 'openExternal';
  claudium.answer(id, await ask(external
    ? { title: 'Open another app?', body: `${origin} wants to open ${target}`, ok: 'Open' }
    : { title: `Allow ${permName(permission)}?`, body: `${origin} wants to use ${permName(permission)}. You can change this later in Settings, under Privacy.`, ok: 'Allow', cancel: 'Block' }));
});

(async () => {
  const { state, user, gifs } = await claudium.boot();
  GIFS = gifs;
  if (state) {
    Object.assign(S.settings, state.settings);
    for (const k of ['groups', 'bookmarks', 'history']) if (Array.isArray(state[k])) S[k] = state[k];
    if (S.settings.restore && Array.isArray(state.tabs)) S.tabs = state.tabs;
  }
  if (!ENGINES.some(e => e[0] === S.settings.engine)) S.settings.engine = 'Google';
  S.settings.name ||= user || 'you';
  buildChrome();
  if (S.tabs.length) activate(tabById(state.active) ? state.active : S.tabs[0].id); else newTab();
  poll();
})();
