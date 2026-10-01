// OrbitDesk Client for Windows — Main Process.
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage } = require('electron');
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

async function initTunnels() {
  try {
    const { TunnelManager } = await import('./tunnels.mjs');
    tunnelManager = new TunnelManager({ serverUrl: 'http://127.0.0.1:7443', control: null });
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
    backgroundColor: '#090d16',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: false,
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
  const iconImg = nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  tray = new Tray(iconImg);
  tray.setToolTip('OrbitDesk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open OrbitDesk', click: () => mainWindow?.show() },
    { type: 'separator' },
    { label: 'Quit OrbitDesk', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
  tray.on('click', () => mainWindow?.show());
}

// IPC Handlers
ipcMain.handle('tunnel:start', async (event, opts) => {
  if (!tunnelManager) throw new Error('Tunnel system not initialized.');
  return tunnelManager.start(opts);
});

ipcMain.handle('tunnel:stop', async (event, id) => {
  if (!tunnelManager) return false;
  return tunnelManager.stop(id);
});

ipcMain.handle('tunnel:list', async () => {
  if (!tunnelManager) return [];
  return tunnelManager.list();
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  await initTunnels();
  createWindow();
  setupTray();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    tunnelManager?.destroyAll();
    app.quit();
  }
});
