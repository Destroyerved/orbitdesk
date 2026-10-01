const { contextBridge, ipcRenderer, shell } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  openExternal: (url) => shell.openExternal(url),
  startTunnel: (opts) => ipcRenderer.invoke('tunnel:start', opts),
  stopTunnel: (id) => ipcRenderer.invoke('tunnel:stop', id),
  listTunnels: () => ipcRenderer.invoke('tunnel:list'),
});
