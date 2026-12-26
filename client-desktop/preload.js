const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  about: () => ipcRenderer.invoke('app:about'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  configureTunnels: (opts) => ipcRenderer.invoke('tunnel:configure', opts),
  startTunnel: (opts) => ipcRenderer.invoke('tunnel:start', opts),
  stopTunnel: (id) => ipcRenderer.invoke('tunnel:stop', id),
  listTunnels: () => ipcRenderer.invoke('tunnel:list'),
  onTunnelEvent: (fn) => {
    const h = (_e, ev) => fn(ev);
    ipcRenderer.on('tunnel:event', h);
    return () => ipcRenderer.off('tunnel:event', h);
  },
});
