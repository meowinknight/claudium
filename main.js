const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, session, shell, webContents } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

if (process.env.CLAUDIUM_PROFILE) app.setPath('userData', path.resolve(process.env.CLAUDIUM_PROFILE));
if (!app.requestSingleInstanceLock()) app.exit();

// Sites sniff for "Electron" and refuse sign-in; present as the Chromium this actually is.
app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|Claudium)\/\S+/g, '');

const WEB = 'persist:web';
const PRIVATE = 'private'; // no persist: prefix, so it lives in memory only
const UI = path.join(__dirname, 'ui', 'index.html');
const isWeb = url => /^https?:/i.test(url);

let win;
const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

/* ---------- storage ---------- */
const file = name => path.join(app.getPath('userData'), name);
function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); }
  catch (e) {
    // keep a damaged file for recovery instead of overwriting it on the next save
    if (e.code !== 'ENOENT') try { fs.renameSync(file(name), file(`${name}.${Date.now()}.bad`)); } catch {}
    return fallback;
  }
}
function save(name, data) {
  fs.writeFileSync(file(name + '.tmp'), JSON.stringify(data));
  fs.renameSync(file(name + '.tmp'), file(name));
}
// Clawd GIFs the user put in <profile>/clawd, by name. None ship with the app.
function clawdGifs() {
  try {
    return Object.fromEntries(fs.readdirSync(file('clawd')).filter(n => n.endsWith('.gif')).map(n => [n.slice(0, -4), fs.readFileSync(file(path.join('clawd', n)))]));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Clawd GIFs:', e.message);
    return {};
  }
}
let state = null;
let perms = {};

/* ---------- permissions ---------- */
const SILENT = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);
const asks = new Map();
let askId = 0;
const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };
const permKey = (permission, details) =>
  permission === 'media' ? (details.mediaTypes || [details.mediaType]).filter(Boolean).sort().join('+') || 'media' : permission;

function setupSession(ses, isPrivate) {
  const store = isPrivate ? {} : perms;
  ses.setPermissionRequestHandler((wc, permission, done, details) => {
    if (SILENT.has(permission)) return done(true);
    const origin = originOf(details.securityOrigin || details.requestingUrl || wc.getURL());
    const key = permKey(permission, details);
    // external apps are asked for every time: one yes must not open every later link
    const remember = permission !== 'openExternal';
    const known = remember && store[origin]?.[key];
    if (known) return done(known === 'allow');
    const id = ++askId;
    asks.set(id, allow => {
      if (remember && allow !== null) {
        (store[origin] ||= {})[key] = allow ? 'allow' : 'block';
        if (!isPrivate) save('permissions.json', perms);
      }
      done(!!allow);
    });
    send('ask', { id, origin, permission: key, target: details.externalURL });
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) =>
    SILENT.has(permission) || store[originOf(origin)]?.[permKey(permission, details)] === 'allow');

  ses.on('will-download', (e, item) => {
    const id = ++downloadId;
    downloads.set(id, item);
    const report = status => send('download', {
      id, status, name: path.basename(item.getSavePath()) || item.getFilename(),
      got: item.getReceivedBytes(), total: item.getTotalBytes()
    });
    item.on('updated', (_, s) => report(s === 'interrupted' ? 'interrupted' : 'progressing'));
    item.once('done', (_, s) => report(s));
    report('progressing');
  });
}
const downloads = new Map();
let downloadId = 0;

/* ---------- shortcuts: caught here so they also work while a page has focus ---------- */
const KEYS = {
  'ctrl+t': 'new-tab', 'ctrl+w': 'close-tab', 'ctrl+shift+t': 'reopen-tab', 'ctrl+shift+n': 'private-tab',
  'ctrl+l': 'address', 'alt+d': 'address', 'ctrl+k': 'search', 'ctrl+f': 'find', 'ctrl+d': 'bookmark',
  'ctrl+r': 'reload', 'f5': 'reload', 'ctrl+shift+r': 'hard-reload', 'ctrl+f5': 'hard-reload',
  'ctrl+tab': 'next-tab', 'ctrl+shift+tab': 'prev-tab', 'alt+arrowleft': 'back', 'alt+arrowright': 'forward',
  'ctrl+,': 'settings', 'ctrl+h': 'history', 'ctrl+j': 'downloads', 'ctrl+b': 'sidebar', 'ctrl+p': 'print',
  'ctrl+shift+i': 'devtools', 'f12': 'devtools', 'ctrl+=': 'zoom-in', 'ctrl++': 'zoom-in', 'ctrl+shift++': 'zoom-in',
  'ctrl+-': 'zoom-out', 'ctrl+0': 'zoom-reset', 'ctrl+o': 'open-file'
};
for (let n = 1; n <= 9; n++) KEYS['ctrl+' + n] = 'tab-' + n;

function bindShortcuts(wc) {
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || (input.control && input.alt)) return; // ctrl+alt is AltGr
    const chord = (input.control ? 'ctrl+' : '') + (input.alt ? 'alt+' : '') + (input.shift ? 'shift+' : '') + input.key.toLowerCase();
    if (!KEYS[chord]) return;
    e.preventDefault();
    if (['address', 'find', 'search'].includes(KEYS[chord])) win.webContents.focus(); // take the keyboard back from the page
    send('command', KEYS[chord]);
  });
}

/* ---------- web contents hardening ---------- */
function handleWindows(wc, owner) {
  wc.setWindowOpenHandler(({ url, disposition }) => {
    // real popups keep window.opener, which OAuth sign-in flows need
    if (disposition === 'new-window' && (isWeb(url) || url === 'about:blank'))
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#191919', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    if (isWeb(url)) send('open-tab', { url, background: disposition === 'background-tab', from: owner });
    return { action: 'deny' };
  });
  wc.on('did-create-window', child => {
    handleWindows(child.webContents, owner);
    // popups have no address bar, so the title always names the host
    const title = () => { if (!child.isDestroyed()) child.setTitle(`${originOf(child.webContents.getURL()) || 'Popup'} - ${child.webContents.getTitle()}`); };
    child.on('page-title-updated', e => { e.preventDefault(); title(); });
    child.webContents.on('did-navigate', title);
  });
}
app.on('web-contents-created', (_, wc) => {
  if (wc.getType() === 'webview') {
    bindShortcuts(wc);
    handleWindows(wc, wc.id);
  }
  wc.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
    if (![WEB, PRIVATE].includes(params.partition) || !/^(https?|file):/i.test(params.src)) e.preventDefault();
  });
});

/* ---------- ipc: only our own page may call in ---------- */
const own = fn => (e, ...args) => {
  if (e.sender !== win?.webContents) throw new Error('blocked');
  return fn(...args);
};
const handlers = {
  boot: () => ({ state, user: os.userInfo().username, gifs: clawdGifs() }),
  window: action => ({
    minimize: () => win.minimize(),
    maximize: () => win.isMaximized() ? win.unmaximize() : win.maximize(),
    close: () => win.close()
  })[action]?.(),
  save: data => { state = data; save('state.json', data); },
  answer: (id, allow) => { asks.get(id)?.(allow); asks.delete(id); },
  perms: () => perms,
  forget: origin => { delete perms[origin]; save('permissions.json', perms); },
  edit: action => { if (['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(action)) win.webContents[action](); },
  copy: text => clipboard.writeText(String(text)),
  paste: () => clipboard.readText(),
  openFile: async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Web pages, PDFs, images', extensions: ['html', 'htm', 'pdf', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'txt'] }, { name: 'All files', extensions: ['*'] }] });
    return r.canceled ? null : pathToFileURL(r.filePaths[0]).href;
  },
  downloadAction: (id, action) => {
    const item = downloads.get(id);
    if (action === 'show' && item) shell.showItemInFolder(item.getSavePath());
    if (action === 'cancel') item?.cancel();
  },
  clearData: () => clearData(),
  clearPrivate: () => clearData([PRIVATE]),
  metrics: tabContentsId => {
    const kb = m => m.memory.workingSetSize;
    const all = app.getAppMetrics();
    const pid = tabContentsId && webContents.fromId(tabContentsId)?.getOSProcessId();
    const tab = all.find(m => m.pid === pid);
    return { app: all.reduce((n, m) => n + kb(m), 0) * 1024, tab: tab ? kb(tab) * 1024 : 0, total: os.totalmem(), free: os.freemem() };
  }
};
for (const [name, fn] of Object.entries(handlers)) ipcMain.handle(name, own(fn));
ipcMain.on('save-sync', (e, data) => { own(handlers.save)(e, data); e.returnValue = true; });

async function clearData(partitions = [WEB, PRIVATE]) {
  for (const p of partitions) {
    const ses = session.fromPartition(p);
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
  }
}
const forgetCookies = async () => { if (state?.settings?.cookies === 'session') await clearData(); };

/* ---------- window ---------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 760, minHeight: 480, frame: false, show: false, backgroundColor: '#191919',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), webviewTag: true, contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  bindShortcuts(win.webContents);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.once('ready-to-show', () => win.show());
  for (const ev of ['maximize', 'unmaximize']) win.on(ev, () => send('maximized', win.isMaximized()));
  win.on('app-command', (_, c) => { // mouse side buttons
    if (c === 'browser-backward') send('command', 'back');
    if (c === 'browser-forward') send('command', 'forward');
  });
  win.loadFile(UI);
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', async () => {
  try { await forgetCookies(); } finally { app.quit(); }
});
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  state = load('state.json', null);
  perms = load('permissions.json', {});
  await forgetCookies(); // also covers a previous run that crashed before it could clear
  setupSession(session.fromPartition(WEB), false);
  setupSession(session.fromPartition(PRIVATE), true);
  createWindow();
});
