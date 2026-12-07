'use strict';

/* 验证网页版：用不带 preload 的 Chromium 窗口加载本地静态服务，
   等价于真实浏览器（没有 window.txDesktop，只有 web-adapter.js 提供的实现）。
   产出：screenshots/05-web-version.png 与控制台诊断。 */

const fs = require('node:fs');
const path = require('node:path');

const { app, BrowserWindow } = require('electron');

const project = path.join(__dirname, '..');
const outDir = path.resolve(process.env.SHOT_DIR || path.join(project, 'screenshots'));
const url = process.env.WEB_URL || 'http://127.0.0.1:8137/index.html';
fs.mkdirSync(outDir, { recursive: true });

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('no-sandbox');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440, height: 1600, show: false, useContentSize: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false }
  });

  const consoleErrors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) consoleErrors.push(String(message).slice(0, 200));
    console.log('[renderer]', level, String(message).slice(0, 200));
  });

  await win.loadURL(url);
  await wait(1200);

  const env = await win.webContents.executeJavaScript(`
    ({
      TX_WEB: !!window.TX_WEB,
      hasTxDesktop: !!window.txDesktop,
      desktopFlag: window.txDesktop ? window.txDesktop.desktop : null,
      hasAmap: !!window.TX_AMAP,
      hasAi: !!window.TX_AI,
      hasStore: !!(window.TX && window.TX.store),
      storageNote: (document.getElementById('storage-note') || {}).textContent || ''
    })
  `);
  console.log('ENV', JSON.stringify(env));

  const amapStatus = await win.webContents.executeJavaScript(
    'window.txDesktop.amapStatus().then(function (s) { return s; })'
  );
  console.log('AMAP STATUS', JSON.stringify(amapStatus));

  // 与桌面版完全相同的填写流程：同城多点打卡
  await win.webContents.executeJavaScript(`
    document.getElementById('modal-root').innerHTML = '';
    document.querySelector('[data-action="mode-solo"]').click();
    function setField(name, value) {
      var el = document.querySelector('[data-field="' + name + '"][data-form-key="solo"]');
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setField('name', '网页版测试');
    setField('origin', '春熙路');
    setField('destination', '成都');
    setField('budget', '800');
    setField('days', '2');
    var wishes = ['武侯祠', '杜甫草堂', '陈麻婆豆腐', '人民公园', '宽窄巷子', '太古里'];
    wishes.forEach(function (w, i) {
      if (i > 0) document.querySelector('[data-action="add-wish"][data-form-key="solo"]').click();
      var el = document.querySelectorAll('[data-field="wish"][data-form-key="solo"]')[i];
      el.value = w;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    document.querySelector('[data-action="generate"][data-target="solo"]').click();
    'ok';
  `).catch((e) => console.log('fill failed', e.message));

  // 高德按串行闸门逐个站点请求，留足时间
  await wait(22000);

  const info = await win.webContents.executeJavaScript(`
    (function () {
      var plans = (window.TX.store().solo || {}).plans || [];
      var p = plans[plans.length - 1];
      if (!p) return { error: '没有生成方案' };
      var rows = (p.stops || []).map(function (s) {
        var near = s.amapNearby || [];
        return {
          name: s.name,
          acts: (s.activities || []).length,
          amap: near.length,
          sample: near.slice(0, 2).map(function (a) { return a.title; })
        };
      });
      var det = document.querySelector('details.stop-act');
      if (det) det.open = true;
      var vw = document.documentElement.clientWidth;
      return {
        stops: rows,
        stopCount: rows.length,
        amapTotal: rows.reduce(function (n, r) { return n + r.amap; }, 0),
        legs: (p.legs || []).length,
        perPerson: p.cost && p.cost.perPerson,
        overflowX: document.documentElement.scrollWidth - vw
      };
    })();
  `);
  console.log('PLAN', JSON.stringify(info, null, 2));

  await wait(400);
  win.showInactive();
  await wait(600);
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, '05-web-version.png'), image.toPNG());
  console.log('saved 05-web-version.png');
  console.log('CONSOLE ERRORS', consoleErrors.length, JSON.stringify(consoleErrors.slice(0, 5)));

  app.quit();
}).catch((e) => {
  console.log('SCRIPT FAILED:', e && e.message);
  app.exit(5);
});

setTimeout(() => { console.log('TIMEOUT'); app.exit(9); }, 120000);
