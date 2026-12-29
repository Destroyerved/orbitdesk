// What the side for other computers may ask the app. Nothing here touches who gets into this PC.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.off(ch, h);
};

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  /** What is known already: { server, email, thisPc, signIn }. signIn is there once, right after this PC was set up. */
  hello: invoke('desktop:hello'),
  onSignIn: on('sign-in'),
  onNavigate: on('navigate'),
  /** For the sidebar: { signedIn, email, admin }. */
  tell: (state) => ipcRenderer.send('desktop:state', state),
  /** A remote computer is open, and gets the whole window. */
  inSession: (yes) => ipcRenderer.send('desktop:session', !!yes),
  showThisPc: () => ipcRenderer.send('desktop:this-pc'),
  configureTunnels: invoke('tunnel:configure'),
  startTunnel: invoke('tunnel:start'),
  stopTunnel: invoke('tunnel:stop'),
  listTunnels: invoke('tunnel:list'),
  onTunnelEvent: on('tunnel:event'),
});
