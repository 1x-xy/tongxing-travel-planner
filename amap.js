/* 高德 Web 服务数据源（可选）。
   桌面端：密钥保存在主进程本地 SQLite，所有请求由主进程发出，页面只拿结果。
   网页端：同一份逻辑在浏览器里直接请求（高德返回 Access-Control-Allow-Origin: *）。
   失败或未配置时由调用方降级到内置数据。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_AMAP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

const HOST = 'https://restapi.amap.com/v3';

/* 优先级：界面上填的 Key（存本机 SQLite） > 环境变量 AMAP_KEY > 构建时内置的默认 Key。
   内置 Key 由主进程在启动时通过 setBuiltinKey 注入，页面永远拿不到明文。 */
let builtinKey = '';
function setBuiltinKey(key) {
  builtinKey = String(key || '').trim();
}
function builtinKeySet() {
  return !!builtinKey;
}

function keyOf(database) {
  const saved = String((database && database.getSetting('amap.key')) || '').trim();
  if (saved) return saved;
  // 浏览器里没有 process，取不到就回落内置 Key
  const env = String((typeof process !== 'undefined' && process.env && process.env.AMAP_KEY) || '').trim();
  if (env) return env;
  return builtinKey;
}

function hasKey(database) {
  return !!keyOf(database);
}

function friendly(status, body) {
  const info = body && String(body.infocode || '');
  if (/CUQPS/i.test(info)) return '高德请求过于频繁（QPS 限流），请稍后再试';
  if (/DAILY_QUERY_OVER_LIMIT|USER_DAILY/i.test(info)) return '高德当日搜索额度已用完，明天会自动恢复';
  if (status === 403 || (body && ['10001', '10002', '10003'].indexOf(String(body.infocode)) >= 0)) {
    return '高德 Key 无效、被限流或未开通对应服务，请检查设置';
  }
  if (status >= 500) return '高德服务暂时不可用，已使用内置数据';
  return body && body.info ? String(body.info).slice(0, 120) : '高德请求失败（HTTP ' + status + '）';
}

/* 个人开发者账号的 Web 服务接口有 QPS 上限（搜索类常见 3 次/秒）。
   这里做一个最小间隔的串行闸门，并给 QPS 报错留一次指数退避重试，
   避免一次方案里连发十几个周边搜索被中途掐断。 */
const MIN_GAP_MS = 320;
let gate = Promise.resolve();
let lastAt = 0;

function throttled(task) {
  const run = gate.then(async () => {
    const wait = MIN_GAP_MS - (Date.now() - lastAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    return task();
  });
  gate = run.catch(() => {});
  return run;
}

async function request(pathname, params, database) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await throttled(() => send(pathname, params, database));
    } catch (e) {
      const retryable = /QPS|频繁/.test(String(e && e.message || ''));
      if (retryable && attempt < 2) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
}

async function send(pathname, params, database) {
  const key = keyOf(database);
  if (!key) throw Object.assign(new Error('尚未配置高德 Key'), { code: 'NO_KEY' });
  const url = new URL(HOST + pathname);
  Object.keys(params || {}).forEach((k) => {
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') url.searchParams.set(k, params[k]);
  });
  url.searchParams.set('key', key);
  url.searchParams.set('output', 'JSON');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let response, text;
  try {
    response = await fetch(url.toString(), { signal: controller.signal });
    text = await response.text();
  } catch (e) {
    throw Object.assign(new Error(e && e.name === 'AbortError' ? '高德请求超时' : '无法连接高德服务'), { code: 'NETWORK' });
  } finally {
    clearTimeout(timer);
  }
  let body;
  try { body = JSON.parse(text); } catch (e) { body = null; }
  if (!response.ok || !body) throw new Error(friendly(response.status, body));
  if (body.status !== '1') throw new Error(friendly(response.status, body));
  return body;
}

// 高德坐标是 GCJ-02，与内置一致。location 用 "lng,lat"。
function normalizePOI(p) {
  const loc = String(p.location || '').split(',');
  return {
    id: 'amap_' + String(p.id || ''),
    name: p.name,
    city: p.cityname || (Array.isArray(p.adname) ? p.adname[0] : p.adname) || '',
    kind: guessKind(p.type || p.typename || ''),
    note: [p.address, (p.businessarea || '')].filter(Boolean).join(' · ') || '高德收录的地点',
    lat: Number(loc[1]), lng: Number(loc[0]),
    distanceKm: p.distance !== undefined ? +(Number(p.distance) / 1000).toFixed(2) : 0,
    cost: 0, time: '1h', slot: 'any',
    rating: p.biz_ext && p.biz_ext.rating ? Number(p.biz_ext.rating) : 0,
    source: 'amap'
  };
}

function guessKind(typename) {
  const s = String(typename || '');
  if (/餐饮|美食|餐厅|小吃|咖啡|茶|甜品|火锅/.test(s)) return '吃';
  if (/购物|商场|超市|便利店|商铺/.test(s)) return '逛';
  if (/景点|公园|广场|古迹|寺院|博物馆|美术馆/.test(s)) return '打卡';
  if (/酒店|宾馆|休闲|娱乐/.test(s)) return '歇脚';
  return '体验';
}

/* 高德的 keywords 不支持「美食|咖啡」这种竖线或语法，它只会当成一整串去模糊匹配，
   结果容易召回住宅院落一类无关 POI。按官方 POI 分类编码过滤才准：
   050000 餐饮服务 / 060000 购物服务 / 080000 体育休闲 / 110000 风景名胜。 */
const NEARBY_TYPES = '050000|060000|080000|110000';

async function around(lat, lng, city, keywords, radius, database, types) {
  const params = {
    location: lng + ',' + lat,
    types: types || NEARBY_TYPES,
    radius: radius || 2000,
    sortrule: 'distance',
    offset: 20,
    page: 1,
    extensions: 'all'
  };
  // 只有在调用方给了单一关键词（不带竖线）时才叠加关键词过滤
  if (keywords && String(keywords).indexOf('|') < 0) params.keywords = keywords;
  const body = await request('/place/around', params, database);
  return (body.pois || [])
    .map(normalizePOI)
    .filter((p) => p.name && p.lat && p.lng && p.kind !== '体验');
}

async function geocode(keyword, city, database) {
  const body = await request('/geocode/geo', { address: keyword, city: city || '' }, database);
  const geo = body.geocodes && body.geocodes[0];
  if (!geo || !geo.location) throw new Error('高德没有找到这个地点：' + keyword);
  const loc = String(geo.location).split(',');
  return { name: keyword, city: city || geo.city || '', lat: Number(loc[1]), lng: Number(loc[0]), source: 'amap' };
}

async function direction(from, to, mode, database) {
  const pathname = mode === 'walking' ? '/direction/walking'
    : mode === 'cycling' ? '/direction/bicycling'
      : mode === 'transit' ? '/direction/transit/integrated' : '/direction/driving';
  const params = mode === 'transit'
    ? { origin: from.lng + ',' + from.lat, destination: to.lng + ',' + to.lat, city: to.city || from.city || '' }
    : { origin: from.lng + ',' + from.lat, destination: to.lng + ',' + to.lat };
  const body = await request(pathname, params, database);
  const route = mode === 'transit' ? body.route : (body.route && body.route.paths && body.route.paths[0]);
  if (!route) throw new Error('高德没有返回这条路径');
  const minutes = Math.round((Number(route.duration || 0) / 60) || 0);
  const distanceKm = +(Number(route.distance || 0) / 1000).toFixed(1);
  return { mode: mode || 'driving', minutes, distanceKm, source: 'amap' };
}

async function test(database) {
  if (!hasKey(database)) throw Object.assign(new Error('尚未配置高德 Key'), { code: 'NO_KEY' });
  const body = await request('/place/text', { keywords: '西湖', city: '杭州', offset: 1 }, database);
  return { ok: true, sample: (body.pois || [])[0] && body.pois[0].name };
}

return { hasKey, keyOf, setBuiltinKey, builtinKeySet, around, geocode, direction, test, normalizePOI, guessKind, NEARBY_TYPES };
});
