// Narrow bridge for the settings, approval and indicator windows (context-isolated, sandboxed).
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const events = ['state', 'config', 'server', 'server-log-line', 'navigate', 'indicator', 'anywhere', 'update'];

contextBridge.exposeInMainWorld('host', {
  get: invoke('ui:get'),
  set: invoke('ui:set'),
  setPin: invoke('ui:setPin'),
  link: invoke('ui:link'),
  unlink: invoke('ui:unlink'),
  kick: invoke('ui:kick'),
  endFullAccess: invoke('ui:end-full-access'),
  history: invoke('ui:history'),
  qr: invoke('ui:qr'),
  open: invoke('ui:open'),
  hideUpdate: invoke('ui:hide-update'),
  anywhere: invoke('ui:anywhere'),
  server: invoke('ui:server'),
  serverLog: invoke('ui:server-log'),
  setupAllInOne: invoke('ui:setup-allinone'),
  finishSetup: invoke('ui:finish-setup'),
  answerApproval: (id, answer) => ipcRenderer.send('approve:answer', id, answer),
  disconnectAll: () => ipcRenderer.send('indicator:disconnect'),
  on: (name, fn) => {
    if (!events.includes(name)) return () => {};
    const h = (_e, d) => fn(d);
    ipcRenderer.on(name, h);
    return () => ipcRenderer.off(name, h);
  },
});
