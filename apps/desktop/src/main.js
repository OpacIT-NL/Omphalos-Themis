import { app, BrowserWindow, shell } from 'electron';

const serverUrl = process.env.DOMINO_SERVER_URL || 'http://127.0.0.1:3100';
const allowedOrigin = new URL(serverUrl).origin;

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#e8e4d7',
    title: 'Domino',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin !== allowedOrigin) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== allowedOrigin) event.preventDefault(); });
  window.loadURL(serverUrl);
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

