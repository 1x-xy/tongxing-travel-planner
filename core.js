/* 同行 · 核心逻辑：本地存储、房间协作、路线生成、顺路推荐、版本迭代 */
(function (global) {
  'use strict';
  var D = global.TX_DATA;
  var KEY = 'tongxing.v1';
  var CHANNEL = 'tongxing-sync';
  var bc = null;
  try { bc = new BroadcastChannel(CHANNEL); } catch (e) { bc = null; }
  var desktop = !!(global.txDesktop && global.txDesktop.desktop);

  function storageGet(key) {
    return desktop ? global.txDesktop.getState() : localStorage.getItem(key);
  }
  function storageSet(key, value) {
    if (desktop) {
      try {
        Promise.resolve(global.txDesktop.setState(value)).catch(function (err) {
          window.dispatchEvent(new CustomEvent('tx-storage-error', { detail: String(err && err.message || err) }));
        });
      } catch (e) {
        window.dispatchEvent(new CustomEvent('tx-storage-error', { detail: String(e && e.message || e) }));
      }
    } else {
      localStorage.setItem(key, value);
    }
  }

  function defaultStore() {
    return { rooms: {}, solo: { form: null, plans: [] }, seq: 1 };
  }
  var store;
  function load() {
    try {
      var raw = storageGet(KEY);
      if (!raw) return defaultStore();
      var s = JSON.parse(raw);
      if (!s.rooms) s.rooms = {};
      if (!s.solo) s.solo = { form: null, plans: [] };
      if (!s.seq) s.seq = 1;
      return s;
    } catch (e) { return defaultStore(); }
  }
  store = load();

  function save(silent) {
    try { storageSet(KEY, JSON.stringify(store)); } catch (e) { }
    if (!silent && bc) { try { bc.postMessage({ t: 'sync', at: Date.now() }); } catch (e) { } }
  }
  function reload() { store = load(); }

  function onSync(fn) {
    window.addEventListener('storage', function (e) { if (e.key === KEY) { reload(); fn(); } });
    if (bc) bc.onmessage = function (e) { if (e.data && e.data.t === 'sync') { reload(); fn(); } };
  }

  function uid(p) { return (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function code6() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = '';
    for (var i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) && n > 0 ? n : d; }

  /* ---------- 身份（每个标签页独立，方便在一台电脑上演示多人） ---------- */
  function myId(roomCode) {
    var k = 'tongxing.me.' + roomCode;
    var v = sessionStorage.getItem(k);
    if (!v) { v = uid('m'); sessionStorage.setItem(k, v); }
    return v;
  }
  function forceNewIdentity(roomCode) {
    sessionStorage.setItem('tongxing.me.' + roomCode, uid('m'));
    return myId(roomCode);
  }
  function memberByMe(room) {
    var id = myId(room.code);
    for (var i = 0; i < room.members.length; i++) if (room.members[i].id === id) return room.members[i];
    return null;
  }

  /* ---------- 房间 ---------- */
  function createRoom(ownerName) {
    var code = code6(), i = 0;
    while (store.rooms[code] && i++ < 50) code = code6();
    var id = forceNewIdentity(code);
    var room = {
      code: code, createdAt: Date.now(), ownerId: id, status: 'open',
      members: [{ id: id, name: (ownerName || '我').trim() || '我', joinedAt: Date.now(), submittedAt: null, form: emptyForm() }],
      plans: [], currentVersion: 0, updates: 0
    };
    store.rooms[code] = room;
    save();
    return room;
  }
  function emptyForm() {
    return {
      name: '', origin: '', destination: '', wishes: [''], budget: 3000, days: 4,
      interests: [], transport: '公共交通', pace: '宽松', date: '',
      tripType: '同城打卡', returnToStart: true
    };
  }
  function getRoom(code) { return store.rooms[String(code || '').trim().toUpperCase()] || null; }
  function joinRoom(code, name) {
    var room = getRoom(code);
    if (!room) return { ok: false, error: '没有找到这个房间，请检查邀请码' };
    if (room.status === 'locked') return { ok: false, error: '房间已锁定，暂时无法加入' };
    var id = forceNewIdentity(room.code);
    var m = { id: id, name: (name || '').trim() || '同伴' + (room.members.length + 1), joinedAt: Date.now(), submittedAt: null, form: emptyForm() };
    m.form.name = m.name;
    room.members.push(m);
    save();
    return { ok: true, room: room, member: m };
  }
  function ensureJoin(code, name) {
    var room = getRoom(code);
    if (!room) return null;
    var m = memberByMe(room);
    if (!m) {
      var id = myId(room.code);
      m = { id: id, name: (name || '').trim() || '同伴' + (room.members.length + 1), joinedAt: Date.now(), submittedAt: null, form: emptyForm() };
      m.form.name = m.name;
      room.members.push(m);
      save();
    }
    return room;
  }
  function updateMemberName(code, name) {
    var room = getRoom(code); if (!room) return;
    var m = memberByMe(room); if (!m) return;
    m.name = (name || '').trim() || m.name;
    m.form.name = m.name;
    save();
  }
  function submitForm(code, form) {
    var room = getRoom(code); if (!room) return { ok: false, error: '房间不存在' };
    var m = memberByMe(room); if (!m) return { ok: false, error: '你不在房间中' };
    var f = normalizeForm(form);
    var local = f.tripType === '同城打卡';
    if (!f.origin) return { ok: false, error: local ? '请填写本次游玩的起点' : '请填写出发地' };
    if (!f.destination) return { ok: false, error: local ? '请填写要玩的城市' : '请填写目的地' };
    if (local && !f.wishes.length) return { ok: false, error: '同城打卡请至少填一个想去的地方' };
    m.name = f.name || m.name;
    m.form = f;
    m.submittedAt = Date.now();
    room.updates = (room.updates || 0) + 1;
    save();
    return { ok: true, room: room, member: m };
  }
  function normalizeForm(f) {
    f = f || {};
    var base = emptyForm();
    var out = {
      name: (f.name || base.name).trim(),
      origin: (f.origin || '').trim(),
      destination: (f.destination || '').trim(),
      wishes: (f.wishes || []).map(function (w) { return String(w || '').trim(); }).filter(Boolean),
      budget: num(f.budget, 3000),
      days: Math.min(14, Math.max(1, Math.round(num(f.days, 4)))),
      interests: Array.isArray(f.interests) ? f.interests.slice() : [],
      transport: f.transport || '公共交通',
      pace: f.pace || '宽松',
      date: f.date || '',
      tripType: f.tripType === '跨城旅行' ? '跨城旅行' : '同城打卡',
      returnToStart: f.returnToStart === undefined ? true : !!f.returnToStart
    };
    return out;
  }
  function deleteRoom(code) {
    delete store.rooms[code]; save();
  }
  function allRooms() {
    return Object.keys(store.rooms).map(function (k) { return store.rooms[k]; })
      .sort(function (a, b) { return b.createdAt - a.createdAt; });
  }
  function exportRoom(code) {
    var room = getRoom(code); if (!room) return null;
    return JSON.stringify({ app: 'tongxing', version: 1, exportedAt: Date.now(), room: room }, null, 2);
  }
  function importRoom(text) {
    try {
      var data = JSON.parse(text);
      var room = data.room || data;
      if (!room || !room.code || !Array.isArray(room.members)) throw new Error('bad');
      room.code = String(room.code).toUpperCase();
      room.plans = room.plans || [];
      room.members = room.members || [];
      store.rooms[room.code] = room;
      save();
      return { ok: true, room: room };
    } catch (e) { return { ok: false, error: '文件格式不正确，请选择本网站导出的房间快照' }; }
  }

  /* ---------- 地理与路线 ---------- */
  function rad(x) { return x * Math.PI / 180; }
  function dist(a, b) {
    var R = 6371, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    // 米级精度（km 保留 3 位），同城几百米的差异才不会被抹平
    return Math.round(2 * R * Math.asin(Math.sqrt(s)) * 1000) / 1000;
  }
  function fmtKm(km) {
    var v = Math.max(0, Number(km) || 0);
    return v < 1 ? Math.round(v * 1000) + ' m' : (Math.round(v * 10) / 10) + ' km';
  }
  function stopFromName(name, source, ownerIds, extra) {
    var sp = D.lookupSpot(name);
    var r = D.resolve(name, extra && extra.city);
    return {
      id: 'st_' + String(name).replace(/\s/g, ''),
      name: name, city: r.city,
      lat: r.lat, lng: r.lng,
      type: sp ? sp.type : (r.type || '自定义'), ticket: sp ? sp.ticket : 0,
      stay: sp ? sp.stay : 2, rating: sp ? sp.rating : 4.2,
      desc: sp ? sp.desc : '你添加的地点，位置按所选城市估算',
      slot: r.slot || (sp && sp.slot) || 'any',
      spend: r.spend || (sp && sp.spend) || 0,
      real: !!r.real, cityLevel: !!r.cityLevel,
      source: source, ownerIds: ownerIds || [],
      custom: !sp, approx: r.approx, hotel: r.hotel || 260
    };
  }
  // 目标函数：总里程 +（闭环时）回起点距离 + 时段错位的惩罚
  function pathCost(origin, path, loop, slotWeight) {
    var total = 0, prev = origin, i;
    for (i = 0; i < path.length; i++) { total += dist(prev, path[i]); prev = path[i]; }
    if (loop && path.length) total += dist(prev, origin);
    if (slotWeight && path.length > 1) {
      for (i = 0; i < path.length; i++) {
        var slot = path[i].slot || 'any';
        if (slot === 'any') continue;
        total += Math.abs(i / (path.length - 1) - D.slotRank(slot)) * slotWeight;
      }
    }
    return total;
  }
  // 2-opt：反转片段消除交叉路线，让同城多点少走回头路
  function twoOpt(origin, path, loop, slotWeight) {
    var best = path.slice(), bestCost = pathCost(origin, best, loop, slotWeight);
    var improved = true, guard = 0;
    while (improved && guard++ < 30) {
      improved = false;
      for (var i = 0; i < best.length - 1; i++) {
        for (var j = i + 1; j < best.length; j++) {
          var cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
          var c = pathCost(origin, cand, loop, slotWeight);
          if (c < bestCost - 0.001) { best = cand; bestCost = c; improved = true; }
        }
      }
    }
    return best;
  }
  function orderStops(origin, list, opts) {
    opts = opts || {};
    var rest = list.slice(), cur = origin, out = [];
    while (rest.length) {
      var best = 0, bd = Infinity;
      for (var i = 0; i < rest.length; i++) {
        var d = dist(cur, rest[i]);
        if (d < bd) { bd = d; best = i; }
      }
      var n = rest.splice(best, 1)[0];
      out.push(n); cur = n;
    }
    if (!opts.localMode) {
      // 跨城：城市目的地排在同城景点之前，作为「抵达某城市」的锚点
      out.slice().forEach(function (cs) {
        if (!D.CITIES[cs.name]) return;
        var at = out.indexOf(cs), first = -1, k;
        for (k = 0; k < out.length; k++) {
          if (out[k] !== cs && out[k].city === cs.name) { first = k; break; }
        }
        if (first >= 0 && first < at) { out.splice(at, 1); out.splice(first, 0, cs); }
      });
    }
    if (opts.loop || opts.slotWeight) out = twoOpt(origin, out, !!opts.loop, opts.slotWeight || 0);
    return out;
  }
  function majority(arr, fallback) {
    var c = {}, best = fallback, n = 0;
    arr.forEach(function (v) {
      if (!v) return;
      c[v] = (c[v] || 0) + 1;
      if (c[v] > n) { n = c[v]; best = v; }
    });
    return best;
  }
  function buildBase(roomLike) {
    var members = roomLike.members.filter(function (m) { return m.submittedAt && m.form; });
    if (!members.length) return null;
    var tripType = majority(members.map(function (m) { return m.form.tripType || '同城打卡'; }), '同城打卡');
    var localMode = tripType === '同城打卡';
    var retVotes = members.filter(function (m) { return m.form.returnToStart !== false; }).length;
    var returnToStart = retVotes >= Math.ceil(members.length / 2);

    var origins = {}, firstOrigin = '';
    members.forEach(function (m) {
      var o = m.form.origin;
      origins[o] = (origins[o] || 0) + 1;
      if (!firstOrigin) firstOrigin = o;
    });
    var startName = firstOrigin, max = 0;
    Object.keys(origins).forEach(function (k) { if (origins[k] > max) { max = origins[k]; startName = k; } });

    // 同城：目的地只用来确定「在哪个城市玩」，不再作为行程中的一个站点
    var cityName = majority(members.map(function (m) { return m.form.destination; }), '');
    var city = localMode
      ? (D.findCity(cityName) || D.findCity(startName) || D.CITIES['北京']).name
      : '';
    var origin = stopFromName(startName, 'origin', [], { city: city || startName });

    var seen = {}, raw = [];
    function add(name, source, ids) {
      if (!name || seen[name]) return;
      seen[name] = 1;
      raw.push(stopFromName(name, source, ids, { city: city || origin.city }));
    }
    members.forEach(function (m) {
      if (!localMode) add(m.form.destination, 'destination', [m.id]);
      (m.form.wishes || []).forEach(function (w) { add(w, 'wish', [m.id]); });
    });
    return {
      origin: origin, rawStops: raw, members: members,
      otherOrigins: Object.keys(origins).filter(function (k) { return k !== startName; }),
      tripType: tripType, localMode: localMode, returnToStart: returnToStart,
      city: city || origin.city
    };
  }
  function bestInsertIndex(origin, stops, spot) {
    var best = 0, bd = Infinity, bestDetour = 0, isExtension = false;
    for (var i = 0; i < stops.length; i++) {
      var a = i === 0 ? origin : stops[i - 1], b = stops[i];
      var detour = dist(a, spot) + dist(spot, b) - dist(a, b);
      if (detour < bd) { bd = detour; best = i; bestDetour = detour; isExtension = false; }
    }
    if (stops.length) {
      var last = stops[stops.length - 1], tail = dist(last, spot);
      if (tail < 70 && tail < bd) { best = stops.length; bestDetour = tail; isExtension = true; }
    }
    return { index: best, detour: Math.max(0, Math.round(bestDetour)), extension: isExtension };
  }
  function applyAccepted(origin, stops, accepted) {
    var out = stops.slice();
    accepted.forEach(function (s) {
      var pos = bestInsertIndex(origin, out, s);
      out.splice(pos.index, 0, s);
    });
    return out;
  }
  // 把按路线排好序的站点切成 days 段：优先保证每天至少 1 个点，再让各天「游玩时长」尽量相等。
  // 以前的做法是「塞满一天再开下一天」，点少天多时会出现前几天很满、后几天全空。
  function splitDays(stops, days, pace) {
    days = Math.max(1, Math.round(days || 1));
    var groups = [], i, n = stops.length;
    for (i = 0; i < days; i++) groups.push([]);
    function wrap() { return groups.map(function (g, idx) { return { day: idx + 1, stops: g }; }); }
    if (!n) return wrap();
    if (n <= days) {
      // 点比天数还少：按路线顺序一站一天铺开（缺的点由 fillGapStops 预先补齐）
      for (i = 0; i < n; i++) groups[i].push(stops[i]);
      return wrap();
    }
    // 连续分段动态规划：dp[g][i] = 前 i 个站点切成 g 天的最小偏差平方和
    var h = stops.map(function (s) { return Math.max(0.5, s.stay || 2); });
    var total = h.reduce(function (a, b) { return a + b; }, 0);
    var target = total / days;
    var pre = [0];
    for (i = 0; i < n; i++) pre.push(pre[i] + h[i]);
    var INF = 1e15;
    var dp = [], cut = [], g, end, st;
    for (g = 0; g <= days; g++) {
      dp.push(new Array(n + 1).fill(INF));
      cut.push(new Array(n + 1).fill(0));
    }
    dp[0][0] = 0;
    for (g = 1; g <= days; g++) {
      for (end = g; end <= n - (days - g); end++) {
        for (st = g - 1; st < end; st++) {
          if (dp[g - 1][st] >= INF) continue;
          var diff = (pre[end] - pre[st]) - target;
          var cost = dp[g - 1][st] + diff * diff;
          if (cost < dp[g][end] - 1e-9) { dp[g][end] = cost; cut[g][end] = st; }
        }
      }
    }
    var bounds = [];
    end = n;
    for (g = days; g >= 1; g--) { bounds.unshift([cut[g][end], end]); end = cut[g][end]; }
    bounds.forEach(function (b, idx) { groups[idx] = stops.slice(b[0], b[1]); });
    return wrap();
  }
  // 判断两个去处名是不是同一个地方（含「熊猫基地 / 成都大熊猫繁育研究基地」这类简称）
  function samePlaceName(a, b) {
    a = String(a || '').replace(/\s/g, ''); b = String(b || '').replace(/\s/g, '');
    if (!a || !b) return false;
    if (a === b) return true;
    function covered(x, y) {
      if (x.length < 3 || x.length > y.length) return false;
      for (var i = 0; i < x.length; i++) if (y.indexOf(x[i]) < 0) return false;
      return true;
    }
    return covered(a, b) || covered(b, a);
  }
  // 站点少于天数时，从本城（同城）/途经城市（跨城）的高分点里补足，保证每天都有安排
  function fillGapStops(stops, days, base, blockedNames) {
    var need = days - stops.length;
    if (need <= 0) return stops;
    var used = {}, cities = [], blocked = blockedNames || [];
    stops.forEach(function (s) { used[s.name] = 1; });
    if (base.localMode) {
      cities = [base.city || base.origin.city];
    } else {
      stops.forEach(function (s) {
        if (s.city && s.city !== base.origin.city && cities.indexOf(s.city) < 0) cities.push(s.city);
      });
    }
    var lists = cities.map(function (city) {
      return (D.spotsForCity(city) || []).filter(function (sp) {
        if (sp.type === '枢纽' || used[sp.name]) return false;
        for (var k = 0; k < blocked.length; k++) if (samePlaceName(blocked[k], sp.name)) return false;
        // 同名/别名点（如「熊猫基地」与「成都大熊猫繁育研究基地」）按坐标或名称去重，避免补出同一个地方
        for (var i = 0; i < stops.length; i++) {
          if (dist(stops[i], sp) < 0.25 || samePlaceName(stops[i].name, sp.name)) return false;
        }
        return true;
      })
        .sort(function (a, b) {
          return ((b.real ? 1 : 0) - (a.real ? 1 : 0)) || (b.rating - a.rating) || ((a.ticket || 0) - (b.ticket || 0));
        });
    });
    var cheapTotal = lists.reduce(function (a, l) { return a + l.filter(function (sp) { return (sp.ticket || 0) <= 80; }).length; }, 0);
    if (cheapTotal >= need) lists = lists.map(function (l) { return l.filter(function (sp) { return (sp.ticket || 0) <= 80; }); });
    var picked = [], round = 0, guard = 0;
    while (picked.length < need && guard++ < 60) {
      var any = false;
      for (var i = 0; i < lists.length && picked.length < need; i++) {
        if (round < lists[i].length) { any = true; picked.push(lists[i][round]); }
      }
      if (!any) break;
      round++;
    }
    if (!picked.length) return stops;
    return stops.concat(picked.map(function (sp) {
      var s = stopFromName(sp.name, 'autoFill', [], { city: sp.city });
      s.autoFilled = true;
      return s;
    }));
  }
  // 估算给定站点按某节奏需要多少天（与 buildPlan 里的天数推导公式一致）
  function estimateDays(stops, targetDays, compact, localMode) {
    var n = stops.length;
    var stay = stops.reduce(function (a, s) { return a + (s.stay || 2); }, 0);
    var need = Math.max(1, Math.ceil(n / (localMode ? 4 : 3)));
    var timeDays = localMode ? Math.max(1, Math.ceil(stay / (compact ? 11 : 9))) : 1;
    return Math.min(14, Math.max(targetDays, need, timeDays));
  }
  // 计划天数被顺路推荐「撑大」时，给出压回目标天数的建议（改紧凑 / 去掉哪些点）
  function buildDayFit(targetDays, actualDays, stops, pace, localMode) {
    if (!targetDays || actualDays <= targetDays) return null;
    function brief(s) { return { name: s.name, stay: s.stay || 2, source: s.source || '', rating: s.rating || 0 }; }
    var totalStay = Math.round(stops.reduce(function (a, s) { return a + (s.stay || 2); }, 0) * 10) / 10;
    var compactDays = estimateDays(stops, targetDays, true, localMode);
    // 优先去「顺路推荐 / 系统补充」的点：停留长、评分低的先去掉
    var removable = stops.filter(function (s) { return s.source === 'recommend' || s.source === 'autoFill'; })
      .sort(function (a, b) { return ((b.stay || 2) - (a.stay || 2)) || ((a.rating || 4) - (b.rating || 4)); });
    var remaining = stops.slice(), removed = [], i;
    for (i = 0; i < removable.length; i++) {
      if (estimateDays(remaining, targetDays, pace === '紧凑', localMode) <= targetDays) break;
      var c1 = removable[i];
      removed.push(c1);
      remaining = remaining.filter(function (x) { return x !== c1; });
    }
    var daysAfterRec = estimateDays(remaining, targetDays, pace === '紧凑', localMode);
    // 顺路点全去掉仍超时：再建议去掉自己清单里停留最长的点（只作为最后手段提示）
    var wishRemoved = [];
    if (daysAfterRec > targetDays) {
      var wishPool = remaining.filter(function (s) { return s.source === 'wish' || s.source === 'destination'; })
        .sort(function (a, b) { return ((b.stay || 2) - (a.stay || 2)) || ((a.rating || 4) - (b.rating || 4)); });
      for (i = 0; i < wishPool.length; i++) {
        if (estimateDays(remaining, targetDays, pace === '紧凑', localMode) <= targetDays) break;
        var c2 = wishPool[i];
        wishRemoved.push(c2);
        remaining = remaining.filter(function (x) { return x !== c2; });
      }
    }
    return {
      targetDays: targetDays, days: actualDays, over: actualDays - targetDays,
      totalStay: totalStay, avgIfTarget: Math.round(totalStay / targetDays * 10) / 10,
      pace: pace, compactOk: compactDays <= targetDays, compactDays: compactDays,
      compactAfterRemoveOk: estimateDays(stops.filter(function (s) { return removed.indexOf(s) < 0; }), targetDays, true, localMode) <= targetDays,
      removeList: removed.map(brief), daysAfterRemove: daysAfterRec,
      wishRemoveList: wishRemoved.map(brief),
      daysAfterWishRemove: estimateDays(remaining, targetDays, pace === '紧凑', localMode)
    };
  }
  function computeCost(origin, stops, days, members, pace, opts) {
    opts = opts || {};
    var people = Math.max(1, members.length);
    var km = 0, prev = origin;
    stops.forEach(function (s) { km += dist(prev, s); prev = s; });
    if (opts.loop && stops.length) km += dist(prev, origin);
    var mode = members[0] && members[0].form.transport === '自驾' ? '自驾' : '公共交通';
    var legs = opts.legs || [];
    var spotSpend = Math.round(stops.reduce(function (a, s) { return a + (s.spend || 0); }, 0) * people);
    // 同城按市内段数计费，跨城按里程计费
    var transport = mode === '自驾' ? Math.round(km * 1.15)
      : (opts.localMode ? Math.round((legs.length * 4 + km * 0.5) * people) : Math.round(km * 0.55 * people));
    var avgHotel = stops.length ? Math.round(stops.reduce(function (a, s) { return a + (s.hotel || 260); }, 0) / stops.length) : 260;
    var nights = Math.max(0, days - 1);
    // 同城当日往返默认不含住宿
    var hotel = opts.localMode ? 0 : nights * avgHotel * Math.ceil(people / 2);
    var ticket = Math.round(stops.reduce(function (a, s) { return a + (s.ticket || 0); }, 0) * people);
    var food = days * (pace === '紧凑' ? 100 : 120) * people;
    var local = days * (opts.localMode ? 20 : 35) * people;
    var total = transport + hotel + ticket + food + local + spotSpend;
    var budgets = members.map(function (m) { return num(m.form.budget, 3000); });
    var limit = Math.min.apply(null, budgets);
    return {
      transport: transport, hotel: hotel, ticket: ticket, food: food, local: local,
      spotSpend: spotSpend, noHotel: !!opts.localMode,
      total: total, perPerson: Math.round(total / people), limit: limit, people: people,
      mode: mode, km: Math.round(km * 10) / 10, days: days, overBudget: Math.round(total / people) > limit,
      memberBudgets: members.map(function (m) { return { name: m.name, budget: num(m.form.budget, 3000) }; })
    };
  }

  /* ---------- 分段交通方案 ---------- */
  function yuan(n) { return '¥' + Math.round(n || 0).toLocaleString('zh-CN'); }
  function minutesText(m) {
    m = Math.max(1, Math.round(m));
    if (m < 60) return m + ' 分钟';
    var h = Math.floor(m / 60), r = m % 60;
    return h + ' 小时' + (r ? ' ' + r + ' 分' : '');
  }
  function legOptions(a, b, km, idx, selfDrive, localMode, ta, tb) {
    var options = [], recKey;

    if (localMode) {
      // 同城：只给步行 / 骑行 / 地铁公交 / 打车，距离精确到米
      if (km <= 2.2) {
        var walkMin = Math.max(2, Math.round(km / 4.5 * 60));
        options.push({
          key: 'walk', icon: '🚶', name: '步行', time: minutesText(walkMin), minutes: walkMin,
          cost: '免费',
          detail: km < 1 ? '只有 ' + fmtKm(km) + '，走过去最省事' : '沿主路步行，顺路还能看看街景'
        });
      }
      if (km <= 9) {
        var bikeMin = Math.max(5, Math.round(km / 14 * 60 + 4));
        options.push({
          key: 'bike', icon: '🚲', name: '骑行 / 共享单车', time: minutesText(bikeMin), minutes: bikeMin,
          cost: '约 ' + yuan(2) + '–' + yuan(5) + ' / 人',
          detail: '短距离最灵活，留意非机动车道与还车点'
        });
      }
      var cline1 = tb.metro[idx % tb.metro.length], cline2 = tb.metro[(idx + 2) % tb.metro.length];
      var cbus = tb.bus[idx % tb.bus.length];
      var cstations = Math.max(1, Math.round(km / 1.2));
      var cmetroMin = Math.round(7 + km / 24 * 60 + (km > 6 ? 6 : 0));
      options.push({
        key: 'transit', icon: '🚇', name: '地铁 / 公交', time: minutesText(cmetroMin), minutes: cmetroMin,
        cost: '约 ' + yuan(km > 15 ? 6 : 3) + ' / 人',
        detail: '乘 ' + cline1 + (km > 6 ? '，换乘 ' + cline2 : '') + '，约 ' + cstations +
          ' 站；也可搭 ' + cbus + '（约 ' + minutesText(cmetroMin + 8) + '）',
        lines: [cline1, cline2, cbus]
      });
      var taxiMin = Math.max(5, Math.round(km / 26 * 60 + 5));
      options.push({
        key: selfDrive ? 'drive' : 'taxi', icon: selfDrive ? '🚗' : '🚕',
        name: selfDrive ? '自驾' : '打车 / 网约车', time: minutesText(taxiMin), minutes: taxiMin,
        cost: selfDrive ? '油费+停车约 ' + yuan(km * 0.9 + 10) : '约 ' + yuan(ta.start + Math.max(0, km - 3) * ta.perKm) + ' / 车',
        detail: selfDrive ? '同城短途，注意老城区停车不便' : '门到门，含等车约 5 分钟；晚高峰会更久'
      });
      if (km <= 1.2) recKey = 'walk';
      else if (km <= 5) recKey = selfDrive ? 'drive' : 'bike';
      else recKey = selfDrive ? 'drive' : 'transit';
      options.forEach(function (o) { o.recommended = o.key === recKey; });
      return options;
    }

    // 跨城：打车/自驾、高铁城际、长途大巴、飞机，超长距离不再显示全程打车
    if (km <= 400) {
      var driveMin = Math.max(8, Math.round(km / 32 * 60 + 6));
      options.push({
        key: selfDrive ? 'drive' : 'taxi', icon: selfDrive ? '🚗' : '🚕',
        name: selfDrive ? '自驾' : '打车 / 网约车',
        time: minutesText(driveMin), minutes: driveMin,
        cost: selfDrive ? '油费+过路费约 ' + yuan(km * 0.9) : '约 ' + yuan(ta.start + Math.max(0, km - 3) * ta.perKm) + ' / 车',
        detail: selfDrive ? '从 ' + a.city + ' 往 ' + b.city + ' 方向行驶，已含市区拥堵预留'
          : '门到门，含等车约 5 分钟；晚高峰可能再久一些'
      });
    }
    if (km <= 2.2) options.push({
      key: 'walk', icon: '🚶', name: '步行', time: minutesText(km / 4.5 * 60),
      minutes: Math.max(2, Math.round(km / 4.5 * 60)), cost: '免费', detail: '沿主路步行过去就好'
    });
    if (km <= 9) options.push({
      key: 'bike', icon: '🚲', name: '骑行 / 共享单车', time: minutesText(km / 14 * 60 + 4),
      minutes: Math.max(5, Math.round(km / 14 * 60 + 4)),
      cost: '约 ' + yuan(2) + '–' + yuan(5) + ' / 人', detail: '适合短距离接驳'
    });
    if (km < 45) {
      var line1 = tb.metro[idx % tb.metro.length], line2 = tb.metro[(idx + 2) % tb.metro.length];
      var busLine = tb.bus[idx % tb.bus.length], stations = Math.max(2, Math.round(km / 1.6));
      var metroMin = Math.round(6 + km / 26 * 60 + (km > 12 ? 7 : 0));
      var busMin = Math.round(8 + km / 16 * 60);
      options.push({
        key: 'transit', icon: '🚇', name: '地铁 / 公交', time: minutesText(metroMin), minutes: metroMin,
        cost: '约 ' + yuan(km > 20 ? 6 : 4) + ' / 人',
        detail: '乘 ' + line1 + (km > 12 ? '，换乘 ' + line2 : '') + '，约 ' + stations +
          ' 站；也可乘 ' + busLine + ' 公交（约 ' + minutesText(busMin) + '）',
        lines: [line1, line2, busLine]
      });
    } else {
      var railMin = Math.round(km / 210 * 60 + 35);
      var m1 = ta.metro[idx % ta.metro.length], m2 = tb.metro[(idx + 1) % tb.metro.length];
      var bus1 = ta.bus[idx % ta.bus.length], bus2 = tb.bus[(idx + 1) % tb.bus.length];
      options.push({
        key: 'transit', icon: '🚄', name: '高铁 / 城际 + 市内接驳', time: minutesText(railMin), minutes: railMin,
        cost: '约 ' + yuan(km * 0.45) + ' / 人',
        detail: '乘 ' + m1 + ' 或 ' + bus1 + ' 到 ' + ta.hub + ' → 高铁/动车（约 ' +
          minutesText(km / 210 * 60) + '）→ 落地换乘 ' + m2 + ' 或 ' + bus2 + ' 到 ' + b.name + ' 附近',
        lines: [m1, m2, bus1, bus2]
      });
      if (km <= 800) {
        var coachMin = Math.round(km / 65 * 60 + 25);
        options.push({
          key: 'coach', icon: '🚌', name: '长途大巴', time: minutesText(coachMin), minutes: coachMin,
          cost: '约 ' + yuan(km * 0.3) + ' / 人',
          detail: '从 ' + a.city + ' 客运站发车到 ' + b.city + '，可乘 ' + bus1 + ' 到客运站；班次以当天为准'
        });
      }
      if (km >= 500) {
        var flyMin = Math.round(km / 700 * 60 + 150);
        options.push({
          key: 'plane', icon: '✈️', name: '飞机 + 机场接驳', time: minutesText(flyMin), minutes: flyMin,
          cost: '约 ' + yuan(km * 0.6 + 120) + ' / 人',
          detail: '乘 ' + m1 + ' / 机场大巴到机场 → 飞行约 ' + minutesText(km / 700 * 60) +
            ' → 落地乘 ' + m2 + ' 或 ' + bus2 + ' 进城；已含候机与往返机场时间',
          lines: [m1, m2, bus1, bus2]
        });
      }
    }
    if (km <= 1.2) recKey = 'walk';
    else if (km <= 5) recKey = selfDrive ? 'drive' : 'bike';
    else if (selfDrive && km <= 400) recKey = 'drive';
    else if (km >= 900 && options.some(function (o) { return o.key === 'plane'; })) recKey = 'plane';
    else recKey = 'transit';
    options.forEach(function (o) { o.recommended = o.key === recKey; });
    return options;
  }

  function buildLegs(origin, stops, members, opts) {
    opts = opts || {};
    var selfDrive = members[0] && members[0].form.transport === '自驾';
    var legs = [];
    function push(a, b, isReturn) {
      var km = dist(a, b);
      var ta = D.transitFor(a.city), tb = D.transitFor(b.city);
      var options = legOptions(a, b, km, legs.length, selfDrive, !!opts.localMode, ta, tb);
      legs.push({
        index: legs.length + 1, from: a.name, to: b.name,
        fromCity: a.city, toCity: b.city, km: km, kmText: fmtKm(km),
        sameCity: a.city === b.city, isReturn: !!isReturn, local: !!opts.localMode,
        options: options,
        recommended: options.filter(function (o) { return o.recommended; })[0] || options[0]
      });
    }
    if (opts.localMode && opts.loop && opts.dayGroups && opts.dayGroups.length > 1) {
      // 多天同城：每天各成一个「起点出发 → 回起点」的小环
      opts.dayGroups.forEach(function (d) {
        var prev = origin;
        d.stops.forEach(function (s) { push(prev, s, false); prev = s; });
        if (d.stops.length) push(prev, origin, true);
      });
    } else {
      var prev = origin;
      stops.forEach(function (s) { push(prev, s, false); prev = s; });
      if (opts.loop && stops.length) push(prev, origin, true);
    }
    return legs;
  }

  // 给每个站点补上建议到达 / 离开时刻，并检查饭点
  function hhmm(min) {
    min = Math.max(0, Math.round(min));
    var h = Math.floor(min / 60) % 24, m = min % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  function attachSchedule(dayGroups, legs, loop) {
    var li = 0;
    dayGroups.forEach(function (d, di) {
      var clock = 9 * 60;
      d.startAt = hhmm(clock);
      d.stops.forEach(function (s) {
        var leg = legs[li++];
        clock += leg ? (leg.recommended.minutes || 10) : 10;
        s.arrive = hhmm(clock);
        clock += (s.stay || 2) * 60;
        s.leave = hhmm(clock);
        s.mealHint = (s.slot === 'noon' && clock >= 11 * 60) ? '正好赶上午饭' :
          (s.slot === 'evening' && clock >= 17 * 60) ? '适合放在傍晚或入夜' : '';
      });
      if (loop && d.stops.length) {
        var ret = legs[li++];
        clock += ret ? (ret.recommended.minutes || 10) : 10;
        d.returnAt = hhmm(clock);
      }
      d.day = di + 1;
    });
  }

  /* ---------- 站点周边玩法：按站点坐标半径找具体店，全局去重 ---------- */
  function toActivity(v, source) {
    return {
      kind: v.kind || '体验', title: v.name || v.title, note: v.note || '',
      time: v.time || '1h', cost: v.cost || 0,
      distanceKm: v.distanceKm == null ? null : v.distanceKm,
      rating: v.rating || 0,
      source: source || v.source || 'builtin'
    };
  }
  function kindFitsSlot(kind, slot) {
    if (!slot || slot === 'any') return true;
    if (slot === 'noon' || slot === 'morning') return kind === '吃' || kind === '买';
    if (slot === 'evening') return kind === '吃' || kind === '打卡' || kind === '歇脚';
    if (slot === 'afternoon') return kind === '歇脚' || kind === '逛' || kind === '体验';
    return true;
  }
  function attachActivities(stops) {
    var used = {};
    stops.forEach(function (s) { used[s.name] = 1; }); // 站点本身不再作为别的站的"附近店"
    stops.forEach(function (s) {
      var chosen = [], slot = s.slot || 'any';
      // 1) 站点附近的具体店：真实坐标用 1.2/2/5 km 逐级放宽；估算坐标放宽更多
      var radii = s.approx ? [4, 10] : [1.2, 2, 5];
      var near = [];
      radii.forEach(function (r) {
        if (near.length >= 4) return;
        (D.nearbyVenues(s.lat, s.lng, s.city, r, used) || []).forEach(function (v) {
          if (near.indexOf(v) < 0 && !used[v.name]) near.push(v);
        });
      });
      near.sort(function (a, b) {
        var am = kindFitsSlot(a.kind, slot) ? 0 : 1, bm = kindFitsSlot(b.kind, slot) ? 0 : 1;
        return am - bm || a.distanceKm - b.distanceKm;
      });
      near.forEach(function (v) {
        if (chosen.length >= 4 || used[v.name]) return;
        used[v.name] = 1;
        chosen.push(toActivity(v, 'builtin'));
      });
      // 2) 内置店铺不够时，用城市级具体清单补齐（同样全局去重，不会重复）
      if (chosen.length < 3) {
        var cityActs = (D.activitiesForCity(s.city) || []).slice().sort(function (a, b) {
          return (kindFitsSlot(a.kind, slot) ? 0 : 1) - (kindFitsSlot(b.kind, slot) ? 0 : 1);
        });
        for (var i = 0; i < cityActs.length && chosen.length < 3; i++) {
          var a = cityActs[i];
          if (used[a.title]) continue;
          used[a.title] = 1;
          chosen.push(toActivity({ name: a.title, kind: a.kind, note: a.note, time: a.time, cost: a.cost }, 'city'));
        }
      }
      // 3) 仍不足才用类型兜底
      if (chosen.length < 2) {
        (D.genericActivities(s) || []).forEach(function (g) {
          if (chosen.length >= 3 || used[g.title]) return;
          used[g.title] = 1;
          chosen.push(toActivity(g, 'generic'));
        });
      }
      s.activities = chosen;
    });
  }
  // 高德异步结果合并进某个站点：放在最前，并保证跨站点不重复
  function applyAmapNearby(plan, stopName, pois) {
    if (!plan || !pois || !pois.length) return 0;
    var used = {};
    (plan.stops || []).forEach(function (s) {
      (s.activities || []).forEach(function (a) { used[a.title] = 1; });
    });
    var added = 0;
    (plan.stops || []).forEach(function (s) {
      if (s.name !== stopName) return;
      var merge = pois.filter(function (p) { return p.name && !used[p.name]; }).slice(0, 4).map(function (p) {
        used[p.name] = 1;
        return toActivity(p, 'amap');
      });
      s.amapNearby = merge;
      added = merge.length;
      (plan.days || []).forEach(function (d) {
        (d.stops || []).forEach(function (ds) {
          if (ds.name === stopName) ds.amapNearby = merge;
        });
      });
    });
    return added;
  }
  function buildCityGuides(origin, stops) {
    var order = [], counts = {}, used = {};
    stops.forEach(function (s) { used[s.name] = 1; });
    [origin].concat(stops).forEach(function (s) {
      if (!s.city) return;
      if (order.indexOf(s.city) < 0) order.push(s.city);
      counts[s.city] = (counts[s.city] || 0) + 1;
    });
    return order.map(function (city) {
      return {
        city: city,
        isOrigin: city === origin.city && (counts[city] || 0) <= 1,
        spots: D.SPOTS.filter(function (sp) { return sp.city === city && !used[sp.name] && sp.type !== '枢纽'; })
          .sort(function (a, b) { return (b.real ? 1 : 0) - (a.real ? 1 : 0) || b.rating - a.rating; }).slice(0, 8),
        activities: D.activitiesForCity(city).slice(0, 6),
        stopCount: counts[city] || 0
      };
    }).filter(function (g) { return g.spots.length || g.activities.length; });
  }

  /* ---------- 顺路推荐 + 城市初访必去 ---------- */
  function recommendations(origin, stops, members, excludeIds, opts) {
    opts = opts || {};
    var local = !!opts.localMode;
    var used = {};
    stops.forEach(function (s) { used[s.name] = 1; });
    (excludeIds || []).forEach(function (n) { used[n] = 1; });
    var interests = {};
    members.forEach(function (m) {
      (m.form.interests || []).forEach(function (it) {
        (D.INTEREST_MAP[it] || []).forEach(function (t) { (interests[t] = interests[t] || []).push(m.name); });
      });
    });

    function makeRec(sp, group, pos) {
      pos = pos || bestInsertIndex(origin, stops, sp);
      var from = pos.index === 0 ? origin.name : stops[Math.min(pos.index - 1, stops.length - 1)].name;
      var to = pos.extension ? '终点之后' : (stops[pos.index] ? stops[pos.index].name : stops[stops.length - 1].name);
      var match = interests[sp.type] || [];
      var reason;
      if (group === 'cityPick') {
        reason = (local ? '第一次来 ' + sp.city + '，' : '你会在「' + sp.city + '」停留，') +
          sp.name + ' 是当地高分' + (sp.type === '美食' ? '觅食地' : '去处') + '，很值得排进去';
      } else {
        reason = pos.extension
          ? '离最后一站 ' + from + ' 仅 ' + fmtKm(pos.detour) + '，可顺手补一个点'
          : (pos.detour < (local ? 0.6 : 15) ? '几乎不绕路，就在 ' + from + ' → ' + to + ' 沿线'
            : '从 ' + from + ' 去 ' + to + ' 途中多绕 ' + fmtKm(pos.detour));
      }
      if (match.length) reason += '；正好合 ' + match.slice(0, 2).join('、') + ' 的口味';
      return {
        id: 'rec_' + sp.id, spotId: sp.id, name: sp.name, city: sp.city, type: sp.type,
        ticket: sp.ticket, stay: sp.stay, rating: sp.rating, desc: sp.desc,
        lat: sp.lat, lng: sp.lng, hotel: (D.CITIES[sp.city] || {}).hotel || 260,
        detourKm: pos.detour, insertIndex: pos.index, extension: pos.extension,
        extraHours: sp.stay, extraCost: sp.ticket + Math.round(sp.stay * 20) + (sp.spend || 0),
        matchedNames: match, group: group, tag: group === 'cityPick' ? '初访必去' : '顺路',
        firstTimer: group === 'cityPick', reason: reason,
        slot: sp.slot || 'any', spend: sp.spend || 0,
        accepted: false, dismissed: false
      };
    }

    var byBucket = {};
    D.SPOTS.forEach(function (sp) {
      if (used[sp.name]) return;
      if (local && sp.city !== opts.city) return;
      if (sp.type === '枢纽') return;
      var pos = bestInsertIndex(origin, stops, sp);
      // 跨城时出发地本地景点不算顺路；同城时整座城市都是目的地，不排除
      if (!local && pos.index === 0 && !pos.extension && dist(origin, sp) < 60) return;
      var seg = 0;
      if (!pos.extension && stops.length) {
        var a = pos.index === 0 ? origin : stops[pos.index - 1], b = stops[pos.index];
        seg = dist(a, b);
      }
      var limit = local ? 3 : Math.max(28, Math.min(320, seg * 0.35));
      if (pos.detour > limit) return;
      var match = interests[sp.type] || [];
      var score = (local ? pos.detour * 12 : pos.detour) - sp.rating * 7 -
        (match.length ? 10 : 0) - ((D.CITIES[sp.city] || {}).heat || 3) * 2;
      // 同城按站点去重（否则整城只出 1 个），跨城按城市去重
      var bucket = local ? sp.name : sp.city;
      if (!byBucket[bucket] || score < byBucket[bucket].score) byBucket[bucket] = { sp: sp, pos: pos, score: score };
    });
    var onRoute = Object.keys(byBucket).map(function (k) { return byBucket[k]; })
      .sort(function (a, b) { return a.score - b.score; }).slice(0, local ? 8 : 6)
      .map(function (o) { used[o.sp.name] = 1; return makeRec(o.sp, 'onRoute', o.pos); });

    // 城市初访清单：同城给本城的高分地点，跨城给途经城市
    var cityOrder = [];
    if (local) {
      cityOrder.push(opts.city || origin.city);
    } else {
      [origin].concat(stops).forEach(function (s) {
        if (s.city && s.city !== origin.city && cityOrder.indexOf(s.city) < 0) cityOrder.push(s.city);
      });
    }
    var cityPicks = [];
    cityOrder.slice(0, 6).forEach(function (city) {
      D.SPOTS.filter(function (sp) { return sp.city === city && !used[sp.name] && sp.type !== '枢纽'; })
        .sort(function (a, b) { return (b.rating - a.rating) || (a.ticket - b.ticket); })
        .slice(0, local ? 9 : 5)
        .forEach(function (sp) { used[sp.name] = 1; cityPicks.push(makeRec(sp, 'cityPick')); });
    });
    return onRoute.concat(cityPicks).slice(0, 24);
  }

  /* ---------- 版本差异 ---------- */
  function diffPlans(prev, next, room) {
    if (!prev) return { initial: true, summary: '首个方案，基于 ' + next.memberNames.length + ' 位成员的偏好生成' };
    var nameOf = function (id) {
      var m = (room.members || []).filter(function (x) { return x.id === id; })[0];
      return m ? m.name : '成员';
    };
    var newMembers = next.memberSnapshot.filter(function (id) { return prev.memberSnapshot.indexOf(id) < 0; }).map(nameOf);
    var pn = {}, nn = {};
    prev.stops.forEach(function (s) { pn[s.name] = 1; });
    next.stops.forEach(function (s) { nn[s.name] = 1; });
    var added = next.stops.filter(function (s) { return !pn[s.name]; }).map(function (s) { return s.name; });
    var removed = prev.stops.filter(function (s) { return !nn[s.name]; }).map(function (s) { return s.name; });
    var common = next.stops.filter(function (s) { return pn[s.name]; }).map(function (s) { return s.name; });
    var commonPrev = prev.stops.filter(function (s) { return nn[s.name]; }).map(function (s) { return s.name; });
    var reordered = 0;
    common.forEach(function (n, i) { if (commonPrev[i] !== n) reordered++; });
    return {
      initial: false, newMembers: newMembers,
      addedStops: added, removedStops: removed, reordered: reordered,
      costDelta: next.cost.perPerson - prev.cost.perPerson,
      kmDelta: next.cost.km - prev.cost.km,
      dayDelta: next.days.length - prev.days.length,
      acceptedDelta: (next.acceptedSpots || []).length - (prev.acceptedSpots || []).length,
      summary: ''
    };
  }

  /* ---------- AI 核心规划：输入收集 → 候选池 → 给 AI 的简报 → 校验 AI 决策 ---------- */
  // 把「成员偏好 + 已采纳地点 + 移除名单」整理成规划输入（与具体排法无关，只做事实收集）
  function collectPlanInputs(roomLike, opts) {
    opts = opts || {};
    var base = buildBase(roomLike);
    if (!base) return { ok: false, error: '还没有人提交偏好，先填写至少一位成员的信息' };
    var prev = roomLike.plans && roomLike.plans.length ? roomLike.plans[roomLike.plans.length - 1] : null;
    // removeNames：本次明确要剔除的站点（压缩天数时去掉顺路推荐 / AI 补充点用）
    var removeSet = {};
    (opts.removeNames || []).forEach(function (n) { removeSet[n] = 1; });
    var inherited = prev ? (prev.acceptedSpots || []).filter(function (s) { return !removeSet[s.name]; }) : [];
    var newly = [];
    if (opts.acceptedIds && opts.acceptedIds.length) {
      var pool = [];
      (roomLike.plans || []).forEach(function (p) {
        (p.recommendations || []).forEach(function (r) { pool.push(r); });
      });
      opts.acceptedIds.forEach(function (rid) {
        var hit = pool.filter(function (r) { return r.id === rid; })[0];
        if (!hit) return;
        if (removeSet[hit.name]) return;
        if (inherited.concat(newly).some(function (s) { return s.name === hit.name; })) return;
        newly.push({
          id: 'st_rec_' + hit.spotId, name: hit.name, city: hit.city, lat: hit.lat, lng: hit.lng,
          type: hit.type, ticket: hit.ticket, stay: hit.stay, rating: hit.rating, desc: hit.desc,
          source: 'recommend', ownerIds: [], custom: false, hotel: hit.hotel,
          slot: hit.slot || 'any', spend: hit.spend || 0
        });
      });
    }
    var acceptedSpots = inherited.concat(newly);
    var excluded = {};
    acceptedSpots.forEach(function (s) { excluded[s.name] = 1; });
    Object.keys(removeSet).forEach(function (n) { excluded[n] = 1; });
    var loop = base.returnToStart;
    var required = base.rawStops.filter(function (s) { return !removeSet[s.name]; });
    acceptedSpots.forEach(function (s) {
      if (!required.some(function (x) { return x.name === s.name; })) required.push(s);
    });
    var maxDays = Math.max.apply(null, base.members.map(function (m) { return num(m.form.days, 4); }));
    var targetDays = Math.min(14, Math.max(1, Math.round(maxDays)));
    var pace = base.members[0].form.pace || '宽松';
    return {
      ok: true, base: base, prev: prev, removeSet: removeSet, acceptedSpots: acceptedSpots,
      excluded: excluded, loop: loop, required: required, maxDays: maxDays, targetDays: targetDays, pace: pace
    };
  }

  // AI 可选的补充候选池（必去清单之外的本城 / 途经城市高分点，按真实度、评分排序，坐标去重）
  function candidatePool(inp) {
    var base = inp.base, cities = [];
    if (base.localMode) {
      cities = [base.city || base.origin.city];
    } else {
      inp.required.forEach(function (s) {
        if (s.city && s.city !== base.origin.city && cities.indexOf(s.city) < 0) cities.push(s.city);
      });
    }
    var blocked = Object.keys(inp.removeSet);
    var lists = cities.map(function (city) {
      return (D.spotsForCity(city) || []).filter(function (sp) {
        if (sp.type === '枢纽') return false;
        for (var i = 0; i < inp.required.length; i++) {
          var s = inp.required[i];
          if (s.name === sp.name || samePlaceName(s.name, sp.name) || dist(s, sp) < 0.25) return false;
        }
        for (var k = 0; k < blocked.length; k++) if (samePlaceName(blocked[k], sp.name)) return false;
        return true;
      }).sort(function (a, b) {
        return ((b.real ? 1 : 0) - (a.real ? 1 : 0)) || (b.rating - a.rating) || ((a.ticket || 0) - (b.ticket || 0));
      });
    });
    var limit = Math.min(14, Math.max(5, inp.targetDays * 2 + 2 - inp.required.length));
    var flat = [], round = 0, guard = 0;
    while (flat.length < limit && guard++ < 50) {
      var any = false;
      for (var i = 0; i < lists.length && flat.length < limit; i++) {
        if (round < lists[i].length) { any = true; flat.push(lists[i][round]); }
      }
      if (!any) break;
      round++;
    }
    return flat.map(function (sp) {
      var s = stopFromName(sp.name, 'autoFill', [], { city: sp.city });
      s.autoFilled = true;
      return s;
    });
  }

  // 给 AI 的规划简报：只含候选事实、距离矩阵与约束，不替 AI 预先排序，也不给现成答案
  function preparePlanBrief(roomLike, opts) {
    opts = opts || {};
    var inp = collectPlanInputs(roomLike, opts);
    if (!inp.ok) return inp;
    var base = inp.base;
    var optional = candidatePool(inp);
    var all = inp.required.concat(optional);
    var matrix = all.map(function (a) {
      return all.map(function (b) { return Math.round(dist(a, b) * 10) / 10; });
    });
    var budgets = base.members.map(function (m) { return num(m.form.budget, 3000); });
    var brief = {
      task: 'itinerary-plan',
      mode: opts.mode === 'room' ? 'room' : 'solo',
      tripType: base.tripType, localMode: base.localMode, city: base.city,
      origin: { name: base.origin.name, city: base.origin.city, lat: Math.round(base.origin.lat * 1e4) / 1e4, lng: Math.round(base.origin.lng * 1e4) / 1e4 },
      returnToStart: inp.loop,
      targetDays: inp.targetDays, maxDays: 14, pace: inp.pace,
      dayCapHours: inp.pace === '紧凑' ? 11 : 9,
      budgetPerPerson: Math.min.apply(null, budgets),
      members: base.members.map(function (m) {
        return {
          name: m.name, days: m.form.days, budget: m.form.budget, pace: m.form.pace,
          transport: m.form.transport, interests: m.form.interests || []
        };
      }),
      candidates: all.map(function (s) {
        return {
          name: s.name, city: s.city, type: s.type, stay: s.stay, ticket: s.ticket || 0,
          rating: s.rating || 0, required: s.source !== 'autoFill', source: s.source || 'optional'
        };
      }),
      distanceKm: matrix,
      previous: inp.prev ? {
        version: inp.prev.version,
        days: (inp.prev.days || []).map(function (d) { return (d.stops || []).map(function (s) { return s.name; }); })
      } : null
    };
    return { ok: true, brief: brief };
  }

  // 能否在 days 天内装下全部站点（每天站点数 ≤ countCap、停留时长合计 ≤ cap）。
  // 用首次适应递减（FFD）找可行装箱：只有确实找到装法才返回 true，宁可放过也不误杀 AI 的合理分天
  function canPackStops(list, days, cap, countCap) {
    var bins = [];
    for (var i = 0; i < days; i++) bins.push({ n: 0, h: 0 });
    var sorted = list.slice().sort(function (a, b) { return (b.stay || 2) - (a.stay || 2); });
    for (var k = 0; k < sorted.length; k++) {
      var h = sorted[k].stay || 2, placed = false;
      for (var b = 0; b < bins.length; b++) {
        if (bins[b].n < countCap && bins[b].h + h <= cap + 0.001) {
          bins[b].n++; bins[b].h += h; placed = true; break;
        }
      }
      if (!placed) return false;
    }
    return true;
  }

  // 校验 AI 返回的分天行程：只认候选池里的地点，必去点一个不能少，只能在确实排不下时增加天数
  function validateAIDecision(inp, decision) {
    function bad(msg) { return { ok: false, code: 'AI_INVALID', error: msg }; }
    if (!decision || typeof decision !== 'object' || !Array.isArray(decision.days)) {
      return bad('AI 没有返回有效的每日行程，请重试');
    }
    var base = inp.base;
    var pool = inp.required.concat(candidatePool(inp));
    var byName = {};
    pool.forEach(function (s) { byName[s.name] = s; });
    function resolveName(raw) {
      var n = String(raw == null ? '' : raw).trim().replace(/^[「『"'（(]+|[」』"'）)]+$/g, '');
      if (byName[n]) return byName[n];
      var hits = pool.filter(function (s) { return samePlaceName(s.name, n); });
      return hits.length === 1 ? hits[0] : null;
    }
    if (decision.days.length < 1 || decision.days.length > 14) return bad('AI 返回的天数不在 1–14 天范围内，请重试');
    if (decision.days.length < inp.targetDays) {
      return bad('计划玩 ' + inp.targetDays + ' 天，AI 只排了 ' + decision.days.length + ' 天，请重新规划');
    }
    var cap = (inp.pace === '紧凑' ? 11 : 9) + 1.5;
    var seen = {}, days = [], allStops = [];
    for (var i = 0; i < decision.days.length; i++) {
      var d = decision.days[i] || {};
      var names = Array.isArray(d.stops) ? d.stops : [];
      if (!names.length) return bad('AI 返回的第 ' + (i + 1) + ' 天没有安排地点，请重试');
      if (names.length > 6) return bad('AI 把第 ' + (i + 1) + ' 天排了超过 6 个点，节奏过紧，请重试');
      var ds = [], staySum = 0;
      for (var j = 0; j < names.length; j++) {
        var s = resolveName(names[j]);
        if (!s) return bad('AI 返回了候选清单之外的地点「' + String(names[j]).slice(0, 24) + '」，已拒绝采用，请重试');
        if (seen[s.name]) return bad('AI 把「' + s.name + '」重复安排了多次，请重试');
        seen[s.name] = 1;
        ds.push(s);
        staySum += (s.stay || 2);
      }
      if (staySum > cap) {
        return bad('AI 把第 ' + (i + 1) + ' 天排了约 ' + staySum + ' 小时，超过每天 ' + (inp.pace === '紧凑' ? 11 : 9) + ' 小时的上限，请重试');
      }
      var dayObj = { day: i + 1, stops: ds };
      if (d.theme) dayObj.theme = String(d.theme).slice(0, 40);
      if (d.note) dayObj.note = String(d.note).slice(0, 300);
      days.push(dayObj);
      allStops = allStops.concat(ds);
    }
    var missing = inp.required.filter(function (s) { return !seen[s.name]; });
    if (missing.length) {
      return bad('AI 漏掉了必去地点：' + missing.slice(0, 5).map(function (x) { return x.name; }).join('、') + '，请重新规划');
    }
    var countCap = base.localMode ? 4 : 3;
    var capBase = inp.pace === '紧凑' ? 11 : 9;
    if (days.length > inp.targetDays && canPackStops(allStops, inp.targetDays, capBase, countCap)) {
      return bad('全部地点按计划 ' + inp.targetDays + ' 天本来排得下，AI 却排成了 ' + days.length + ' 天，请压缩回 ' + inp.targetDays + ' 天');
    }
    var added = allStops.filter(function (s) { return s.source === 'autoFill'; });
    var stopNames = {};
    allStops.forEach(function (s) { stopNames[s.name] = 1; });
    var tips = (Array.isArray(decision.stopTips) ? decision.stopTips : []).filter(function (t) {
      return t && stopNames[t.name];
    }).slice(0, 30).map(function (t) {
      return { name: t.name, tip: String(t.tip || '').slice(0, 200), time: String(t.time || '').slice(0, 20) };
    });
    var generatedAt = decision.generatedAt || Date.now();
    var insight = {
      overview: String(decision.overview || '').slice(0, 600),
      dayRhythm: days.map(function (dd, idx) {
        return {
          day: 'Day ' + (idx + 1),
          text: [dd.theme, dd.note].filter(Boolean).join('：') || '按顺序游玩，留出交通与用餐时间'
        };
      }),
      stopTips: tips,
      recommendationAdvice: String(decision.recommendationAdvice || '').slice(0, 200),
      budgetAdvice: String(decision.budgetAdvice || '').slice(0, 200),
      groupAdvice: String(decision.groupAdvice || '').slice(0, 200),
      model: String(decision.model || ''), generatedAt: generatedAt, plannedBy: 'ai'
    };
    return {
      ok: true, days: days, stops: allStops, insight: insight,
      addedCount: added.length, addedNames: added.map(function (s) { return s.name; }),
      aiDayReason: String(decision.dayReason || '').slice(0, 200)
    };
  }


  /* ---------- 方案生成 ---------- */
  function buildPlan(roomLike, opts) {
    opts = opts || {};
    var inp = collectPlanInputs(roomLike, opts);
    if (!inp.ok) return inp;
    if (!opts.aiDecision) {
      return { ok: false, code: 'AI_REQUIRED', error: '路线规划由 AI 完成：请先在「AI 设置」填写 AI 密钥，再生成路线' };
    }
    var decision = validateAIDecision(inp, opts.aiDecision);
    if (!decision.ok) return decision;
    var base = inp.base, prev = inp.prev, loop = inp.loop;
    var maxDays = inp.maxDays, pace = inp.pace, targetDays = inp.targetDays;
    var days = decision.days.length;
    var dayGroups = decision.days;
    var stops = decision.stops;
    var dayReason = [];
    if (decision.aiDayReason) dayReason.push(decision.aiDayReason);
    if (days > targetDays) {
      dayReason.push('原计划 ' + targetDays + ' 天，按全部地点的停留时长与每天上限，AI 排成 ' + days + ' 天' +
        (base.localMode ? '（每天从起点出发并回到起点）' : ''));
    }
    if (decision.addedCount) {
      dayReason.push('为让 ' + days + ' 天每天都有安排，AI 从' + (base.localMode ? '本城' : '途经城市') +
        '高分候选里补了 ' + decision.addedCount + ' 个点（标注「AI 补充」），可按需替换');
    }
    dayReason = dayReason.join('；');
    // 计划天数被顺路推荐 / AI 补充撑大时，生成「压回计划天数」的建议（改紧凑 / 去掉哪些点）
    var dayFit = buildDayFit(targetDays, days, stops, pace, base.localMode);
    var legs = buildLegs(base.origin, stops, base.members, {
      localMode: base.localMode, loop: loop, dayGroups: dayGroups
    });
    var cost = computeCost(base.origin, stops, days, base.members, pace, {
      localMode: base.localMode, loop: loop, legs: legs
    });
    var recs = recommendations(base.origin, stops, base.members, Object.keys(inp.excluded), {
      localMode: base.localMode, city: base.city, loop: loop
    });
    attachActivities(stops);
    attachSchedule(dayGroups, legs, loop);
    var guides = buildCityGuides(base.origin, stops);
    var travelMinutes = legs.reduce(function (a, l) { return a + (l.recommended.minutes || 0); }, 0);
    var version = (roomLike.plans ? roomLike.plans.length : 0) + 1;
    var plan = {
      version: version, createdAt: Date.now(), createdBy: opts.by || '我',
      reason: opts.reason || (version === 1 ? '首次生成' : '方案更新'),
      memberSnapshot: base.members.map(function (m) { return m.id; }),
      memberNames: base.members.map(function (m) { return m.name; }),
      origin: base.origin, otherOrigins: base.otherOrigins,
      stops: stops, days: dayGroups, cost: cost, legs: legs, cityGuides: guides,
      travelMinutes: travelMinutes,
      tripType: base.tripType, localMode: base.localMode,
      returnToStart: loop, city: base.city, dayReason: dayReason, dayFit: dayFit,
      acceptedSpots: inp.acceptedSpots, recommendations: recs,
      dismissed: opts.dismissed || false, pace: pace, mode: cost.mode,
      plannedBy: 'ai', aiInsight: decision.insight, aiModel: decision.insight.model || ''
    };
    plan.diff = diffPlans(prev, plan, roomLike);
    return { ok: true, plan: plan };
  }

  function generateRoomPlan(code, opts) {
    var room = getRoom(code);
    if (!room) return { ok: false, error: '房间不存在' };
    opts = opts || {};
    if (!opts.by) { var me = memberByMe(room); opts.by = me ? me.name : '成员'; }
    var r = buildPlan(room, opts);
    if (!r.ok) return r;
    room.plans.push(r.plan);
    room.currentVersion = r.plan.version;
    room.lastPlanAt = Date.now();
    save();
    return r;
  }
  function generateSoloPlan(form, opts) {
    opts = opts || {};
    var f = normalizeForm(form);
    var local = f.tripType === '同城打卡';
    if (!f.origin) return { ok: false, error: local ? '请填写本次游玩的起点' : '请填写出发地' };
    if (!f.destination) return { ok: false, error: local ? '请填写要玩的城市' : '请填写目的地' };
    if (local && !f.wishes.length) return { ok: false, error: '同城打卡请至少填一个想去的地方' };
    var fake = {
      members: [{ id: 'solo', name: f.name || '我', submittedAt: 1, form: f }],
      plans: store.solo.plans, currentVersion: store.solo.plans.length
    };
    opts.by = opts.by || '我';
    var r = buildPlan(fake, opts);
    if (!r.ok) return r;
    store.solo.form = f;
    store.solo.plans.push(r.plan);
    save();
    return r;
  }
  function setDismissed(target, version) {
    var plans = target === 'solo' ? store.solo.plans : (getRoom(target) || {}).plans;
    if (!plans) return;
    var p = plans.filter(function (x) { return x.version === version; })[0];
    if (p) { p.dismissed = true; p.recommendations.forEach(function (r) { r.dismissed = true; }); save(); }
  }
  function needsUpdate(room) {
    if (!room.plans.length) return false;
    var last = room.plans[room.plans.length - 1];
    var submitted = room.members.filter(function (m) { return m.submittedAt; }).map(function (m) { return m.id; });
    return submitted.some(function (id) { return last.memberSnapshot.indexOf(id) < 0; }) ||
      room.members.some(function (m) { return m.submittedAt && last.createdAt && m.submittedAt > last.createdAt; });
  }
  function resetSolo() { store.solo = { form: null, plans: [] }; save(); }

  /* ---------- 模式 A：按总预算 + 人数，从候选城市里推荐去哪 ---------- */
  function cityProfile(cityName, days, interests) {
    var c = D.CITIES[cityName] || { name: cityName, hotel: 260, heat: 3, lat: 0, lng: 0 };
    var spots = D.spotsForCity(cityName);
    var types = {};
    spots.forEach(function (s) { types[s.type] = (types[s.type] || 0) + 1; });
    var avgTicket = spots.length ? Math.round(spots.reduce(function (a, s) { return a + (s.ticket || 0); }, 0) / spots.length) : 40;
    var interestHits = (interests || []).reduce(function (a, it) {
      var keys = (D.INTEREST_MAP[it] || []);
      return a + keys.reduce(function (b, k) { return b + (types[k] || 0); }, 0);
    }, 0);
    var top = spots.slice().sort(function (a, b) { return b.rating - a.rating; }).slice(0, 3);
    return {
      city: cityName, hotel: c.hotel || 260, heat: c.heat || 3,
      avgTicket: avgTicket, spotCount: spots.length, interestHits: interestHits,
      lat: c.lat, lng: c.lng,
      highlights: top.map(function (s) { return s.name; }),
      // 单人单天基础花费：住宿 + 门票 + 餐饮 + 市内交通
      perDay: Math.round((c.hotel || 260) + avgTicket + 120 + 35)
    };
  }
  function recommendDestinations(input) {
    input = input || {};
    var total = num(input.totalBudget, 0);
    var people = Math.min(20, Math.max(1, Math.round(num(input.people, 1))));
    var days = Math.min(14, Math.max(1, Math.round(num(input.days, 4))));
    var interests = Array.isArray(input.interests) ? input.interests : [];
    var originCity = String(input.originCity || '').trim();
    var candidates = (input.cities || []).map(function (c) { return String(c || '').trim(); }).filter(Boolean);
    candidates = candidates.filter(function (c, i) { return candidates.indexOf(c) === i; });
    if (total < 100) return { ok: false, error: '请填写总预算（至少 100 元）' };
    if (!candidates.length) return { ok: false, error: '请至少选择一个候选城市' };

    var perPersonCap = Math.round(total / people);
    var origin = D.findCity(originCity);
    var interestCount = Math.max(1, interests.length);
    var profiles = candidates.map(function (c) {
      var p = cityProfile(c, days, interests);
      var interKm = origin ? dist(origin, p) : 0;
      var rail = Math.round(interKm * 0.45 * 2); // 往返高铁，未填出发地时不计
      var onSite = p.perDay * days;
      var est = onSite + rail;
      var fit = perPersonCap > 0 ? Math.min(2, perPersonCap / Math.max(1, est)) : 0;
      // 评分拆解：热度 + 丰富度（封顶，避免景点多的城市靠数量碾压）+ 口味匹配率（比例制）+ 同城出发 + 预算宽裕度 - 城际交通惩罚
      var heatScore = p.heat * 2;
      var varietyScore = Math.min(6, p.spotCount) * 0.15;
      var matchRate = p.spotCount && interests.length
        ? Math.min(1, p.interestHits / (p.spotCount * interestCount)) : 0;
      var tasteScore = matchRate * 4;
      var nearScore = origin && c === origin.name ? 1.2 : 0;
      var travelPenalty = origin ? Math.min(3, rail / 700) : 0;
      var spareScore = fit > 1 ? Math.min(1.5, (fit - 1) * 1.2) : 0;
      var value = heatScore + varietyScore + tasteScore + nearScore - travelPenalty + spareScore;
      return {
        city: c, perDay: p.perDay, hotel: p.hotel, onSite: onSite, interKm: Math.round(interKm), rail: rail,
        estimate: est, affordable: est <= perPersonCap, fit: fit, value: value,
        matchRate: matchRate, score: Math.round(value * 100) / 100,
        highlights: p.highlights, spotCount: p.spotCount, interestHits: p.interestHits,
        reason: (est <= perPersonCap ? '预算内可覆盖' : '略超人均上限') + ' · ' + p.highlights.slice(0, 2).join('、') +
          (p.interestHits ? ' · 合你选的口味' : '') +
          (origin ? (c === origin.name ? ' · 就在出发地，免城际交通' : ' · 距' + origin.name + '约 ' + Math.round(interKm) + ' km') : '')
      };
    });
    profiles.sort(function (a, b) {
      if (a.affordable !== b.affordable) return a.affordable ? -1 : 1;
      return (b.value - a.value) || (a.estimate - b.estimate);
    });

    // 贪心选城市组合：优先 affordable、价值高，直到总预算用完
    var chosen = [], spent = 0;
    profiles.forEach(function (p) {
      if (chosen.length >= 4) return;
      var add = p.estimate + (chosen.length ? Math.round(p.rail * 0.5) : 0);
      if (chosen.length && spent + add > total) return;
      if (!chosen.length && !p.affordable && profiles.some(function (x) { return x.affordable; })) return;
      chosen.push(p); spent += add;
    });
    if (!chosen.length && profiles.length) { chosen = [profiles[0]]; spent = profiles[0].estimate; }

    var remaining = Math.max(0, total - spent);
    var plan = {
      total: total, people: people, days: days, perPersonCap: perPersonCap,
      cities: chosen, alternatives: profiles.filter(function (p) { return chosen.indexOf(p) < 0; }).slice(0, 4),
      overBudgetCities: candidates.filter(function (c) {
        var p = profiles.filter(function (x) { return x.city === c; })[0];
        return p && !p.affordable;
      }),
      spent: spent, remaining: remaining,
      overBudget: spent > total,
      note: (people > 1
        ? '按 ' + total + ' 元总预算、' + people + ' 人计算，人均上限 ' + money(perPersonCap) + '。'
        : '按总预算 ' + money(total) + ' 计算。') +
        (origin ? '已计入从 ' + origin.name + ' 往返的城际交通估算。' : '未填出发城市，城际交通暂按 0 计。')
    };
    return { ok: true, plan: plan };
  }
  function money(n) { return '¥' + Math.round(n || 0).toLocaleString('zh-CN'); }

  function resetSolo() { store.solo = { form: null, plans: [] }; save(); }

  global.TX = {
    store: function () { return store; },
    save: save, reload: reload, onSync: onSync, clone: clone, uid: uid, num: num,
    dist: dist, fmtKm: fmtKm, normalizeForm: normalizeForm, emptyForm: emptyForm,
    myId: myId, forceNewIdentity: forceNewIdentity, memberByMe: memberByMe,
    createRoom: createRoom, getRoom: getRoom, joinRoom: joinRoom, ensureJoin: ensureJoin,
    updateMemberName: updateMemberName, submitForm: submitForm, deleteRoom: deleteRoom,
    allRooms: allRooms, exportRoom: exportRoom, importRoom: importRoom,
    generateRoomPlan: generateRoomPlan, generateSoloPlan: generateSoloPlan,
    setDismissed: setDismissed, needsUpdate: needsUpdate, resetSolo: resetSolo,
    buildPlan: buildPlan, preparePlanBrief: preparePlanBrief,
    applyAmapNearby: applyAmapNearby,
    recommendDestinations: recommendDestinations, cityProfile: cityProfile
  };
})(window);
