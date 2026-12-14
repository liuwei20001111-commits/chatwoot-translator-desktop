const { app, BrowserWindow, ipcMain, Notification } = require('electron');
const path = require('node:path');

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 650,
    title: 'Chatwoot Translator Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('http:request', async (_event, options) => {
  const { url, method = 'GET', headers = {}, body } = options || {};
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('Invalid request URL');
  const response = await fetch(url, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
  return data;
});

ipcMain.handle('notify:message', (_event, payload = {}) => {
  if (!Notification.isSupported()) return false;
  new Notification({
    title: payload.title || 'New Chatwoot message',
    body: payload.body || 'You have a new message.'
  }).show();
  return true;
});
