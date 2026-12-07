'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const { LocalDatabase } = require('./db');
const { callAI, testAI } = require('./ai');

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
  ipcMain.handle('db:stats', () => database.stats());
  ipcMain.handle('db:location', () => database.file);
  ipcMain.handle('ai:generate', async (_e, payload) => callAI(defaultSettings(), payload, database));
  ipcMain.handle('ai:test', async () => testAI(defaultSettings(), database));
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:new-window', (_e, query) => createWindow(query || ''));
  ipcMain.handle('app:show-db-location', async () => {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '本地数据位置',
      message: '房间、成员、方案版本与 AI 调用记录保存在本机 SQLite 数据库：\n' + database.file,
      buttons: ['确定']
    });
    return result.response;
  });
}

app.whenReady().then(async () => {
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
