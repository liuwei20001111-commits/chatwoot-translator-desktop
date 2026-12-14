const { app, BrowserWindow, ipcMain, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

let win;
const profilesFile = () => path.join(app.getPath('userData'), 'chatwoot-profiles.enc');
const translationKeysFile = () => path.join(app.getPath('userData'), 'translation-keys.enc');
function readTranslationKeys() {
  const { safeStorage } = require('electron');
  if (!fs.existsSync(translationKeysFile())) return {};
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密服务不可用，无法读取翻译密钥');
  const value = JSON.parse(safeStorage.decryptString(fs.readFileSync(translationKeysFile())));
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function writeTranslationKeys(keys) {
  const { safeStorage } = require('electron');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持安全凭据存储，不能保存翻译 API Key');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(translationKeysFile(), safeStorage.encryptString(JSON.stringify(keys)), { mode: 0o600 });
}
function readProfiles() {
  if (!fs.existsSync(profilesFile())) return [];
  const { safeStorage } = require('electron');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密服务不可用，无法读取已保存账号');
  const plain = safeStorage.decryptString(fs.readFileSync(profilesFile()));
  const data = JSON.parse(plain);
  return Array.isArray(data) ? data : [];
}
function writeProfiles(profiles) {
  const { safeStorage } = require('electron');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持安全凭据存储，请勿保存 Token');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(profilesFile(), safeStorage.encryptString(JSON.stringify(profiles)), { mode: 0o600 });
}
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 650,
    title: 'Chatwoot Translator Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true
    }
  });
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    let target; try { target = new URL(params.src || 'https://app.chatwoot.com'); } catch { event.preventDefault(); return; }
    if (target.protocol !== 'https:') { event.preventDefault(); return; }
    webPreferences.nodeIntegration = false; webPreferences.contextIsolation = true; webPreferences.sandbox = true; webPreferences.webSecurity = true;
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

ipcMain.handle('profiles:list', () => readProfiles().map(({id,name,baseUrl,accountId}) => ({id,name,baseUrl,accountId})));
ipcMain.handle('profiles:save', (_event, p = {}) => {
  const { name, baseUrl, accountId, token } = p;
  let parsedUrl; try { parsedUrl = new URL(baseUrl); } catch { throw new Error('Chatwoot 地址格式无效'); }
  if (!name?.trim() || !['http:','https:'].includes(parsedUrl.protocol) || !/^\d+$/.test(String(accountId || '')) || !token?.trim()) throw new Error('请填写有效名称、Chatwoot 地址、数字 Account ID 和 API Token');
  const list = readProfiles(); const id = p.id || crypto.randomUUID(); const i = list.findIndex(x => x.id === id);
  const item = {id, name:name.trim(), baseUrl:parsedUrl.origin + parsedUrl.pathname.replace(/\/$/, ''), accountId:String(accountId), token:token.trim()};
  if (i >= 0) list[i] = item; else list.push(item); writeProfiles(list);
  return {id:item.id,name:item.name,baseUrl:item.baseUrl,accountId:item.accountId};
});
ipcMain.handle('profiles:get', (_event, id) => { const p = readProfiles().find(x => x.id === id); if (!p) throw new Error('找不到该账号配置'); return p; });
ipcMain.handle('profiles:delete', (_event, id) => { writeProfiles(readProfiles().filter(x => x.id !== id)); return true; });
ipcMain.handle('translation-key:get', (_event, engine) => { if (!['google','deepl'].includes(engine)) return ''; return readTranslationKeys()[engine] || ''; });
ipcMain.handle('translation-key:save', (_event, {engine, key} = {}) => {
  if (!['google','deepl'].includes(engine)) throw new Error('不支持保存此翻译引擎的密钥');
  const keys = readTranslationKeys();
  if (typeof key !== 'string' || !key.trim()) delete keys[engine]; else keys[engine] = key.trim();
  if (Object.keys(keys).length) writeTranslationKeys(keys);
  else if (fs.existsSync(translationKeysFile())) fs.unlinkSync(translationKeysFile());
  return {saved: Boolean(keys[engine])};
});
