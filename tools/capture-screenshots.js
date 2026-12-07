'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

const project = path.join(__dirname, '..');
const outDir = path.resolve(process.env.SHOT_DIR || path.join(project, 'screenshots'));
fs.mkdirSync(outDir, { recursive: true });
app.setPath('userData', path.join(outDir, '.electron-user-data'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('no-sandbox');

function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

app.whenReady().then(async () => {
  ipcMain.on('db:getState', (event) => { event.returnValue = ''; });
  ipcMain.handle('db:setState', () => true);
  ipcMain.handle('db:settings:get', () => ({
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: ''
  }));
  ipcMain.handle('db:settings:set', () => ({}));
  ipcMain.handle('db:settings:amap:get', () => ({ keySet: false, key: '' }));
  ipcMain.handle('db:settings:amap:set', () => ({ keySet: false, key: '' }));
  ipcMain.handle('amap:status', () => ({ keySet: false }));
  ipcMain.handle('amap:around', () => ({ ok: false, pois: [] }));
  ipcMain.handle('amap:geocode', () => ({ ok: false }));
  ipcMain.handle('amap:direction', () => ({ ok: false }));
  ipcMain.handle('amap:test', () => ({ ok: false, error: '未配置' }));
  ipcMain.handle('app:version', () => '1.0.0');

  const win = new BrowserWindow({
    width: 1440, height: 1000, show: false,
    webPreferences: {
      preload: path.join(project, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  win.webContents.on('console-message', (_e, level, message) => {
    console.log('[renderer]', level, message);
  });
  await win.loadFile(path.join(project, 'index.html'));
  await wait(900);

  async function shot(name) {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name), image.toPNG());
    console.log('saved', name);
  }

  await shot('01-home.png');

  await win.webContents.executeJavaScript(`document.querySelector('[data-action="mode-budget"]').click()`);
  await wait(300);
  await win.webContents.executeJavaScript(`document.querySelector('[data-action="budget-recommend"]').click()`);
  await wait(400);
  await shot('01b-budget-recommend.png');

  await win.webContents.executeJavaScript(`document.querySelector('[data-action="go-home"]').click()`);
  await wait(200);
  await win.webContents.executeJavaScript(`document.querySelector('[data-action="ai-settings"]').click()`);
  await wait(400);
  await shot('02-ai-settings.png');

  await win.webContents.executeJavaScript(`
    document.getElementById('modal-root').innerHTML = '';
    document.querySelector('[data-action="mode-solo"]').click();
    'ok';
  `).catch((e) => console.log('step1 failed', e.message));
  await wait(300);
  await win.webContents.executeJavaScript(`
    function setField(name, value) {
      var el = document.querySelector('[data-field="' + name + '"][data-form-key="solo"]');
      if (!el) throw new Error('field missing: ' + name);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setField('name', '小林');
    setField('origin', '春熙路');
    setField('destination', '成都');
    setField('budget', '800');
    setField('days', '2');
    var wishes = ['武侯祠', '杜甫草堂', '陈麻婆豆腐', '人民公园', '宽窄巷子', '太古里', '熊猫基地'];
    wishes.forEach(function (w, i) {
      if (i > 0) document.querySelector('[data-action="add-wish"][data-form-key="solo"]').click();
      var el = document.querySelectorAll('[data-field="wish"][data-form-key="solo"]')[i];
      el.value = w;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    var btn = document.querySelector('[data-action="generate"][data-target="solo"]');
    if (!btn) throw new Error('generate button missing');
    btn.click();
    'ok';
  `).catch((e) => console.log('step2 failed', e.message));
  await wait(900);
  await shot('03-route-plan.png');

  app.quit();
});
