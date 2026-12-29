// The sidebar shows where you are and lets you go elsewhere, nothing more.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shell', {
  go: (place) => ipcRenderer.send('shell:go', place),
  onState: (fn) => { ipcRenderer.on('state', (_e, s) => fn(s)); ipcRenderer.send('shell:ready'); },
});
