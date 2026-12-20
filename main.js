'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const { LocalDatabase } = require('./db');
const { planAI, testAI } = require('./ai');
const amap = require('./amap');

// 内置 Key（可选）：没在设置里填、也没有环境变量时用它兜底
try {
  amap.setBuiltinKey(require('./amap-default').key);
} catch (e) {
  console.log('未提供内置高德 Key（可选）：', e.code || e.message);
}

let database = null;
let mainWindow = null;

// 禁用硬件加速，避免无独立显卡或远程桌面环境下 GPU 进程崩溃
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('no-sandbox');

function createWindow(extraQuery = '') {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1080,
    minHeight: 720,
    title: '同行 · 旅行路线规划',
    autoHideMenuBar: true,
    backgroundColor: '#f7f8f5',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'), extraQuery ? { query: extraQuery } : undefined);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http') || url.startsWith('https')) shell.openExternal(url);
    return { action: 'deny' };
  });
  return win;
}

function defaultSettings() {
  return {
    baseUrl: database.getSetting('ai.baseUrl') || 'https://api.openai.com/v1',
    model: database.getSetting('ai.model') || 'gpt-4o-mini',
    apiKey: database.getSetting('ai.apiKey') || ''
  };
}

function amapSettings() {
  const saved = database.getSetting('amap.key') || '';
  return {
    keySet: amap.hasKey(database),
    // 只回传用户自己保存的 Key；内置 Key 不下发到页面
    key: saved,
    builtin: !saved && amap.builtinKeySet()
  };
}

function registerIPC() {
  ipcMain.on('db:getState', (event) => {
    event.returnValue = database.getState() || '';
  });
  ipcMain.handle('db:setState', (_e, value) => {
    database.setState(String(value || ''));
    return true;
  });
  ipcMain.handle('db:settings:get', () => defaultSettings());
  ipcMain.handle('db:settings:set', (_e, settings) => {
    const s = settings || {};
    if (s.baseUrl !== undefined) database.setSetting('ai.baseUrl', s.baseUrl);
    if (s.model !== undefined) database.setSetting('ai.model', s.model);
    if (s.apiKey !== undefined) database.setSetting('ai.apiKey', s.apiKey);
    return defaultSettings();
  });
  ipcMain.handle('db:settings:amap:get', () => amapSettings());
  ipcMain.handle('db:settings:amap:set', (_e, s) => {
    if (s && s.key !== undefined) database.setSetting('amap.key', s.key);
    return amapSettings();
  });
  ipcMain.handle('db:stats', () => database.stats());
  ipcMain.handle('db:location', () => database.file);
  // AI 规划是核心流程：统一返回 { ok, decision } / { ok:false, code, message }，渲染层无需解析 IPC 抛错文本
  ipcMain.handle('ai:plan', async (_e, brief) => {
    try { return { ok: true, decision: await planAI(defaultSettings(), brief, database) }; }
    catch (e) { return { ok: false, code: (e && e.code) || 'AI_ERROR', message: String((e && e.message) || e) }; }
  });
  ipcMain.handle('ai:test', async () => {
    try { return await testAI(defaultSettings(), database); }
    catch (e) { return { ok: false, code: (e && e.code) || 'AI_ERROR', error: String((e && e.message) || e) }; }
  });
  ipcMain.handle('amap:status', () => ({ keySet: amap.hasKey(database) }));
  ipcMain.handle('amap:test', async () => amap.test(database));
  ipcMain.handle('amap:around', async (_e, p) => {
    try {
      return { ok: true, pois: await amap.around(p.lat, p.lng, p.city, p.keywords, p.radius, database, p.types) };
    } catch (e) { return { ok: false, error: e.message, pois: [] }; }
  });
  ipcMain.handle('amap:geocode', async (_e, p) => {
    try { return { ok: true, place: await amap.geocode(p.keyword, p.city, database) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('amap:direction', async (_e, p) => {
    try { return { ok: true, route: await amap.direction(p.from, p.to, p.mode, database) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:new-window', (_e, query) => createWindow(query || ''));
  ipcMain.handle('app:show-db-location', async () => {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '本地数据位置',
      message: '房间、成员、方案版本与 AI 调用记录保存在本机 SQLite 数据库：\n' + database.file,
      buttons: ['打开所在文件夹', '确定'],
      defaultId: 1,
      cancelId: 1
    });
    if (result.response === 0) shell.showItemInFolder(database.file);
    return result.response;
  });
}

// 单实例：避免两个进程同时写同一个 SQLite，也避免 Chromium 重写用户数据目录导致
// safeStorage（DPAPI）已加密的密钥无法解密
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  if (!gotLock) return;
  database = new LocalDatabase();
  const file = await database.open();
  console.log('SQLite database:', file);
  registerIPC();
  mainWindow = createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (database) database.close();
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});
