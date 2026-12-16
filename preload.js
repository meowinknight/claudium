const { contextBridge, ipcRenderer } = require('electron');

const call = name => (...args) => ipcRenderer.invoke(name, ...args);
const CALLS = ['boot', 'window', 'save', 'answer', 'perms', 'forget', 'edit', 'copy', 'paste', 'openFile', 'downloadAction', 'clearData', 'clearPrivate', 'metrics'];
const EVENTS = ['command', 'open-tab', 'ask', 'download', 'maximized'];

contextBridge.exposeInMainWorld('claudium', {
  ...Object.fromEntries(CALLS.map(n => [n, call(n)])),
  saveSync: data => ipcRenderer.sendSync('save-sync', data),
  on: (name, fn) => { if (EVENTS.includes(name)) ipcRenderer.on(name, (_, data) => fn(data)); }
});
