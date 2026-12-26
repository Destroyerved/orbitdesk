// OrbitDesk client: main process.
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, nativeTheme } = require('electron');
const path = require('node:path');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.setAppUserModelId('dev.orbitdesk.client');

let mainWindow;
let tray;
let tunnelManager = null;

const ICON = path.join(__dirname, 'assets', 'icon.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'tray.png');

async function initTunnels() {
  try {
    const { TunnelManager } = await import('./tunnels.mjs');
    tunnelManager = new TunnelManager({
      knownHostsFile: path.join(app.getPath('userData'), 'known-hosts.json'),
      onEvent: (ev) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tunnel:event', ev);
        }
      },
    });
  } catch (err) {
    console.warn('Could not initialize TunnelManager:', err.message);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'OrbitDesk',
    icon: ICON,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17191b' : '#e9ebed',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'app', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupTray() {
  const raw = nativeImage.createFromPath(TRAY_ICON);
  const iconImg = raw.isEmpty() ? nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }) : raw;
  tray = new Tray(iconImg);
  tray.setToolTip('OrbitDesk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open OrbitDesk', click: () => { if (mainWindow) mainWindow.show(); else createWindow(); } },
    { type: 'separator' },
    { label: 'Quit OrbitDesk', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
  tray.on('click', () => { if (mainWindow) mainWindow.show(); else createWindow(); });
}

const fromMain = (e) => mainWindow && !mainWindow.isDestroyed() && e.sender === mainWindow.webContents;

/** The version, and the file that brings a newer one. */
ipcMain.handle('app:about', (event) => {
  if (!fromMain(event)) throw new Error('denied');
  const kind = process.platform === 'win32' ? 'Windows.exe' : `Linux.${process.env.APPIMAGE ? 'AppImage' : 'deb'}`;
  return { version: app.getVersion(), file: `OrbitDesk-Client-${kind}` };
});

ipcMain.handle('app:open-external', (event, url) => {
  if (!fromMain(event)) throw new Error('denied');
  if (/^https?:\/\//i.test(String(url))) return shell.openExternal(String(url));
  throw new Error('Only http(s) URLs are allowed.');
});

ipcMain.handle('tunnel:configure', async (event, opts) => {
  if (!fromMain(event)) throw new Error('denied');
  if (!tunnelManager) throw new Error('Tunnel system not initialized.');
  return tunnelManager.configure(opts);
});

ipcMain.handle('tunnel:start', async (event, opts) => {
  if (!fromMain(event)) throw new Error('denied');
  if (!tunnelManager) throw new Error('Tunnel system not initialized.');
  try {
    return await tunnelManager.start(opts);
  } catch (err) { // thrown from here, it would reach the page without its code
    return { error: err.message, code: err.code, pinned: err.pinned, presented: err.presented };
  }
});

ipcMain.handle('tunnel:stop', async (event, id) => {
  if (!fromMain(event)) throw new Error('denied');
  if (!tunnelManager) return false;
  return tunnelManager.stop(id);
});

ipcMain.handle('tunnel:list', async (event) => {
  if (!fromMain(event)) throw new Error('denied');
  if (!tunnelManager) return [];
  return tunnelManager.list();
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    createWindow();
  }
});

app.whenReady().then(async () => {
  await initTunnels();
  createWindow();
  setupTray();
});

app.on('before-quit', () => {
  tunnelManager?.destroyAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    tunnelManager?.destroyAll();
    app.quit();
  }
});
