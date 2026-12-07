'use strict';

/* 用本机已保存的高德 Key 走真实接口，验证「生成方案后站点自动补充高德店铺」的完整链路。
   产出：SHOT_DIR/04-route-plan-amap.png 与各站点玩法统计。 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app, BrowserWindow, ipcMain } = require('electron');
const { LocalDatabase } = require(path.join(__dirname, '..', 'db.js'));
const amap = require(path.join(__dirname, '..', 'amap.js'));

const project = path.join(__dirname, '..');
const outDir = path.resolve(process.env.SHOT_DIR || path.join(project, 'screenshots'));
fs.mkdirSync(outDir, { recursive: true });
app.setPath('userData', path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'tongxing-travel-planner'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('no-sandbox');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  let db = null;
  let key = '';
  try {
    db = new LocalDatabase();
    await db.open();
    key = db.getSetting('amap.key');
    if (!key) { try { amap.setBuiltinKey(require(path.join(project, 'amap-default')).key); } catch (e) { /* 无内置 Key */ } }
    if (!key) key = amap.keyOf({ getSetting: () => '' }); // 内置 Key / 环境变量兜底
  } catch (e) { console.log('db open failed', e.message); }

  ipcMain.on('db:getState', (event) => { event.returnValue = ''; });
  ipcMain.handle('db:setState', () => true);
  ipcMain.handle('db:settings:get', () => ({ baseUrl: '', model: '', apiKey: '' }));
  ipcMain.handle('db:settings:set', () => ({}));
  ipcMain.handle('db:settings:amap:get', () => ({ keySet: !!key, key: key }));
  ipcMain.handle('db:settings:amap:set', () => ({ keySet: !!key, key: key }));
  ipcMain.handle('amap:status', () => ({ keySet: !!key }));
  ipcMain.handle('amap:around', async (_e, arg) => {
    try {
      const pois = await amap.around(arg.lat, arg.lng, arg.city, arg.keywords, arg.radius, { getSetting: () => key }, arg.types);
      console.log('[amap] around', arg.city, arg.lat.toFixed(4), arg.lng.toFixed(4), '→', pois.length, 'pois',
        pois.slice(0, 3).map((p) => p.name + '/' + p.kind).join(' | '));
      return { ok: true, pois };
    } catch (e) {
      console.log('[amap] around failed:', String(e && e.message || e));
      return { ok: false, error: String(e && e.message || e) };
    }
  });
  ipcMain.handle('amap:test', () => ({ ok: true }));
  ipcMain.handle('amap:geocode', () => ({ ok: false }));
  ipcMain.handle('amap:direction', () => ({ ok: false }));
  ipcMain.handle('app:version', () => '1.0.0');

  const win = new BrowserWindow({
    width: 1440, height: 2050, show: false, useContentSize: true,
    webPreferences: {
      preload: path.join(project, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  win.webContents.on('console-message', (_e, level, message) => console.log('[renderer]', level, message));
  await win.loadFile(path.join(project, 'index.html'));
  // 隐藏窗口里 capturePage 不跟随滚动位置，先无焦点显示出来再截
  win.showInactive();
  await wait(900);

  await win.webContents.executeJavaScript(`
    document.getElementById('modal-root').innerHTML = '';
    document.querySelector('[data-action="mode-solo"]').click();
    function setField(name, value) {
      var el = document.querySelector('[data-field="' + name + '"][data-form-key="solo"]');
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setField('name', '小林');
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

  await wait(9000);

  const info = await win.webContents.executeJavaScript(`
    (function () {
      var plans = (window.TX.store().solo || {}).plans || [];
      var p = plans[plans.length - 1];
      var rows = (p.stops || []).map(function (s) {
        var acts = s.activities || [];
        var near = s.amapNearby || [];
        return {
          name: s.name,
          activities: acts.length,
          amapNearby: near.length,
          amapNames: near.map(function (a) { return a.title + ' · ' + (a.note || '').slice(0, 24); })
        };
      });
      var det = document.querySelector('details.stop-act');
      if (det) det.open = true;
      var vw = document.documentElement.clientWidth;
      var rc = document.querySelector('.right-col');
      var wide = [];
      Array.prototype.forEach.call(rc.querySelectorAll('*'), function (el) {
        if (el.offsetWidth > 900) {
          wide.push({
            tag: el.tagName.toLowerCase(),
            cls: String(el.className || '').slice(0, 50),
            w: el.offsetWidth,
            display: getComputedStyle(el).display,
            ws: getComputedStyle(el).whiteSpace,
            parent: el.parentElement ? String(el.parentElement.className || '').slice(0, 30) : ''
          });
        }
      });
      return {
        stops: rows,
        amapTotal: rows.reduce(function (n, r) { return n + r.amapNearby; }, 0),
        overflowX: document.documentElement.scrollWidth - vw,
        viewport: vw,
        wide: wide.slice(0, 10)
      };
    })();
  `);
  console.log(JSON.stringify(info, null, 2));
  await wait(300);
  // 单独一步滚动：render() 会重建节点，和上一段放一起容易被重置
  const scrollInfo = await win.webContents.executeJavaScript(`
    (function () {
      var d = document.querySelector('details.stop-act');
      if (d) d.open = true;
      var out = { scrollTop: document.scrollingElement ? document.scrollingElement.scrollTop : -1 };
      var n = d;
      out.chain = [];
      while (n && n !== document.body) {
        var cs = getComputedStyle(n);
        out.chain.push(n.tagName.toLowerCase() + '.' + String(n.className || '').slice(0, 24)
          + ' sh=' + n.scrollHeight + ' ch=' + n.clientHeight + ' ov=' + cs.overflowY);
        n = n.parentElement;
      }
      if (d) d.scrollIntoView({ block: 'start' });
      out.after = document.scrollingElement ? document.scrollingElement.scrollTop : -1;
      out.detTop = d ? Math.round(d.getBoundingClientRect().top) : -1;
      return out;
    })();
  `);
  console.log('scroll:', JSON.stringify(scrollInfo));
  await wait(700);
  const before = await win.webContents.executeJavaScript(
    '({top: document.scrollingElement.scrollTop, vh: document.documentElement.clientHeight, vw: document.documentElement.clientWidth})');
  console.log('before capture:', JSON.stringify(before));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: before.vw, height: before.vh });
  fs.writeFileSync(path.join(outDir, '04-route-plan-amap.png'), image.toPNG());
  console.log('saved 04-route-plan-amap.png');

  if (db) db.close();
  app.quit();
}).catch((e) => {
  console.log('SCRIPT FAILED:', e && e.message);
  app.exit(5);
});

setTimeout(() => {
  console.log('TIMEOUT');
  app.exit(9);
}, 90000);
