'use strict';

/* 打包纯静态网页版到 web/ 目录：只带浏览器需要的前端文件，
   并注入访问统计与站点图标。桌面版源文件不受影响。
   用法：npm run build:web */

const fs = require('node:fs');
const path = require('node:path');

const project = path.join(__dirname, '..');
const out = path.join(project, 'web');

const FILES = [
  'index.html', 'styles.css', 'data.js', 'core.js', 'app.js',
  'amap.js', 'amap-default.js', 'ai.js', 'web-adapter.js'
];

const FAVICON = '<link rel="icon" href="data:image/svg+xml,'
  + "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'>"
  + "<circle cx='20' cy='20' r='19' fill='%230F766E'/>"
  + "<path d='M9 26.5c4.2-1.1 6.6-4.1 9.1-8.6 2.3-4.2 4.7-5.9 8.2-6.2' stroke='%23F7C873' stroke-width='2.6' stroke-linecap='round' fill='none'/>"
  + "<circle cx='27' cy='11.5' r='2.6' fill='%23F7C873'/>"
  + '</svg>">';

const ANALYTICS = '<script async src="https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-analytics@latest/lib/analytics.global.js"></script>';

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

FILES.forEach((name) => {
  const from = path.join(project, name);
  if (!fs.existsSync(from)) throw new Error('缺少文件：' + name);
  fs.copyFileSync(from, path.join(out, name));
});

const entry = path.join(out, 'index.html');
let html = fs.readFileSync(entry, 'utf8');
if (html.indexOf('workbuddy-analytics') < 0) {
  html = html.replace('</head>', '  ' + FAVICON + '\n  ' + ANALYTICS + '\n</head>');
}
fs.writeFileSync(entry, html);

const total = FILES.reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0);
console.log('web/ 已生成：' + FILES.length + ' 个文件，' + (total / 1024).toFixed(0) + ' KB');
