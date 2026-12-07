'use strict';

/* 把高德 Web 服务 Key 写入本机 SQLite（与「高德设置」弹窗保存的效果一致）。
   用法：AMAP_KEY=xxxx [env -u ELECTRON_RUN_AS_NODE] npx electron tools/set-amap-key.js [dir ...]

   Key 只从环境变量读取，不落在源码或仓库里。
   注意：safeStorage 的加密密钥（Chromium Local State）是跟着 userData 目录走的，
   必须在 app ready 之前 app.setPath('userData', dir)，且一次进程只处理一个目录；
   多个目录时本脚本会自动起子进程逐个写入并各自校验。 */

const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

function defaultTargets() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return [
    path.join(appData, 'tongxing-travel-planner'),
    path.join(appData, '同行旅行路线规划')
  ];
}

function mask(key) {
  if (!key) return '';
  return key.slice(0, 4) + '*'.repeat(Math.max(0, key.length - 8)) + key.slice(-4);
}

// 子进程模式：TONGXING_TARGET 指定唯一目标目录
const target = String(process.env.TONGXING_TARGET || '').trim();
if (target) {
  const { app } = require('electron');
  app.setPath('userData', target);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-software-rasterizer');
  app.commandLine.appendSwitch('no-sandbox');

  app.whenReady().then(async () => {
    const key = String(process.env.AMAP_KEY || '').trim();
    const { LocalDatabase } = require(path.join(__dirname, '..', 'db.js'));
    const amap = require(path.join(__dirname, '..', 'amap.js'));
    try {
      if (!key) throw new Error('未提供 AMAP_KEY 环境变量');
      const probe = await amap.test({ getSetting: () => key });
      const db = new LocalDatabase();
      await db.open();
      db.setSetting('amap.key', key);
      db.close();

      // 重新打开一次，确认真的能读回来（避免 write-only 的假成功）
      const check = new LocalDatabase();
      await check.open();
      const readBack = check.getSetting('amap.key');
      check.close();
      if (readBack !== key) throw new Error('写入后回读不一致（加密密钥与目录不匹配）');

      console.log(JSON.stringify({ ok: true, dir: target, sample: probe.sample || '', readBack: true }));
      app.exit(0);
    } catch (e) {
      console.log(JSON.stringify({ ok: false, dir: target, error: String(e && e.message || e) }));
      app.exit(2);
    }
  });
} else {
  // 主进程模式：校验 Key，再为每个目录拉起一个子进程
  const key = String(process.env.AMAP_KEY || '').trim();
  if (!key) {
    console.log(JSON.stringify({ ok: false, error: '未提供 AMAP_KEY 环境变量' }));
    process.exit(1);
  }
  const args = process.argv.slice(1).filter((a) => path.isAbsolute(a) && !/\.js$/i.test(a));
  const dirs = args.length ? args : defaultTargets();
  const electron = process.execPath;
  const results = [];
  for (const dir of dirs) {
    const env = Object.assign({}, process.env, { TONGXING_TARGET: dir });
    delete env.ELECTRON_RUN_AS_NODE; // 有值就会被 Electron 当成纯 Node 跑，必须删掉
    const child = spawnSync(electron, [__filename], { env, encoding: 'utf8' });
    const line = String(child.stdout || '').split('\n').filter((l) => l.trim().startsWith('{')).pop();
    let parsed;
    try { parsed = JSON.parse(line); } catch (e) { parsed = { ok: false, error: '子进程无有效输出', raw: String(child.stdout || '').slice(-300) }; }
    results.push(Object.assign({ dir }, parsed));
  }
  const ok = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok, key: mask(key), results }, null, 2));
  process.exit(ok ? 0 : 2);
}
