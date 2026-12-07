'use strict';

/* 高德 Web 服务数据源（可选）。
   密钥只保存在主进程本地 SQLite，不通过 contextBridge 下发到页面；
   所有请求由主进程发出，前端只拿到结果。失败/未配置时由调用方降级到内置数据。 */

const HOST = 'https://restapi.amap.com/v3';

function keyOf(database) {
  return String(database.getSetting('amap.key') || '').trim();
}

function hasKey(database) {
  return !!keyOf(database);
}

function friendly(status, body) {
  if (status === 403 || (body && ['10001', '10002', '10003'].indexOf(String(body.infocode)) >= 0)) {
    return '高德 Key 无效、被限流或未开通对应服务，请检查设置';
  }
  if (status >= 500) return '高德服务暂时不可用，已使用内置数据';
  return body && body.info ? String(body.info).slice(0, 120) : '高德请求失败（HTTP ' + status + '）';
}

async function request(pathname, params, database) {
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
    kind: guessKind(p.typename || ''),
    note: [p.address, (p.businessarea || '')].filter(Boolean).join(' · ') || '高德收录的地点',
    lat: Number(loc[1]), lng: Number(loc[0]),
    distanceKm: p.distance !== undefined ? +(Number(p.distance) / 1000).toFixed(1) : 0,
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

async function around(lat, lng, city, keywords, radius, database) {
  const body = await request('/place/around', {
    location: lng + ',' + lat,
    keywords: keywords || '美食|咖啡|小店|景点',
    radius: radius || 2000,
    sortrule: 'distance',
    offset: 20,
    page: 1,
    extensions: 'base'
  }, database);
  return (body.pois || []).map(normalizePOI).filter((p) => p.name && p.lat && p.lng);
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

module.exports = { hasKey, keyOf, around, geocode, direction, test, normalizePOI, guessKind };
