/* 网页版适配层。
   桌面端这 9 个能力由 Electron 主进程通过 IPC 提供；在浏览器里用 fetch + localStorage 顶掉。
   关键点：这里刻意不设置 desktop: true —— core.js 据此判断走 localStorage 持久化，
   于是房间、方案、版本记录全部落在用户自己的浏览器里，不经过任何服务器。 */
(function () {
  'use strict';

  // Electron 里 preload 已经提供了完整实现，直接让位
  if (window.txDesktop && window.txDesktop.desktop) return;
  if (!window.TX_AMAP || !window.TX_AI) {
    // 缺依赖时不要静默失败，留一条显眼的日志方便排查
    console.error('[web] 缺少 amap.js 或 ai.js，网页版能力不可用');
  }

  var SETTINGS_KEY = 'tongxing.web.settings';
  var AMAP_KEY_STORAGE = 'tongxing.web.amapKey';
  var DEFAULT_BASE_URL = 'https://api.openai.com/v1';
  var DEFAULT_MODEL = 'gpt-4o-mini';

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      if (raw.charAt(0) === '{') {
        var v = JSON.parse(raw);
        return v && typeof v === 'object' ? v : fallback;
      }
      return { key: raw };
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 隐私模式下可能拒绝 */ }
  }

  var savedAmap = readJSON(AMAP_KEY_STORAGE, {});
  var builtinKey = '';
  try {
    if (window.TX_AMAP_DEFAULT && window.TX_AMAP_DEFAULT.key) {
      builtinKey = String(window.TX_AMAP_DEFAULT.key).trim();
    }
  } catch (e) { builtinKey = ''; }

  // 内置 Key 只交给高德模块内部使用，不进入页面可见的设置对象
  if (window.TX_AMAP && builtinKey) window.TX_AMAP.setBuiltinKey(builtinKey);

  // 高德模块只依赖一个 getSetting，这里用轻量假数据库满足它
  var amapDb = {
    getSetting: function (name) {
      if (name === 'amap.key') return String(savedAmap.key || '');
      return '';
    }
  };

  function aiSettings() {
    var s = readJSON(SETTINGS_KEY, {});
    return {
      baseUrl: String(s.baseUrl || DEFAULT_BASE_URL),
      model: String(s.model || DEFAULT_MODEL),
      apiKey: String(s.apiKey || '')
    };
  }

  function amapView() {
    var saved = String(savedAmap.key || '');
    return {
      keySet: !!(saved || builtinKey),
      key: saved,
      builtin: !saved && !!builtinKey
    };
  }

  // 浏览器把跨域失败一律表现为 TypeError: Failed to fetch，原样抛出会让人以为是断网
  function translateNetworkError(e) {
    var msg = String((e && e.message) || e);
    if (e && (e.code === 'NETWORK' || /Failed to fetch|NetworkError|Load failed/i.test(msg))) {
      var err = new Error('浏览器拦截了这次跨域请求。若接口不允许网页直连，请改用桌面版');
      err.code = 'NETWORK';
      return err;
    }
    return e;
  }

  window.TX_WEB = true;
  window.txDesktop = {
    // 说明：不写 desktop: true
    getSettings: function () {
      return Promise.resolve(aiSettings());
    },
    setSettings: function (s) {
      var next = aiSettings();
      s = s || {};
      if (s.baseUrl !== undefined) next.baseUrl = String(s.baseUrl);
      if (s.model !== undefined) next.model = String(s.model);
      if (s.apiKey !== undefined) next.apiKey = String(s.apiKey);
      writeJSON(SETTINGS_KEY, next);
      return Promise.resolve(aiSettings());
    },
    getAmapSettings: function () {
      return Promise.resolve(amapView());
    },
    setAmapSettings: function (s) {
      if (s && s.key !== undefined) {
        savedAmap = { key: String(s.key || '').trim() };
        writeJSON(AMAP_KEY_STORAGE, savedAmap);
      }
      return Promise.resolve(amapView());
    },
    amapStatus: function () {
      return Promise.resolve({ keySet: !!(String(savedAmap.key || '') || builtinKey) });
    },
    amapTest: function () {
      return window.TX_AMAP.test(amapDb);
    },
    amapAround: function (p) {
      p = p || {};
      return window.TX_AMAP.around(p.lat, p.lng, p.city, p.keywords, p.radius, amapDb, p.types)
        .then(function (pois) { return { ok: true, pois: pois }; })
        .catch(function (e) { return { ok: false, error: String((e && e.message) || e), pois: [] }; });
    },
    amapGeocode: function (p) {
      p = p || {};
      return window.TX_AMAP.geocode(p.keyword, p.city, amapDb)
        .then(function (place) { return { ok: true, place: place }; })
        .catch(function (e) { return { ok: false, error: String((e && e.message) || e) }; });
    },
    amapDirection: function (p) {
      p = p || {};
      return window.TX_AMAP.direction(p.from, p.to, p.mode, amapDb)
        .then(function (route) { return { ok: true, route: route }; })
        .catch(function (e) { return { ok: false, error: String((e && e.message) || e) }; });
    },
    aiPlan: function (brief) {
      return window.TX_AI.planAI(aiSettings(), brief, null).then(function (decision) {
        return { ok: true, decision: decision };
      }, function (e) {
        e = translateNetworkError(e);
        return { ok: false, code: (e && e.code) || 'AI_ERROR', message: String((e && e.message) || e) };
      });
    },
    aiTest: function () {
      return window.TX_AI.testAI(aiSettings(), null).then(function (r) {
        return r;
      }, function (e) {
        e = translateNetworkError(e);
        return { ok: false, code: (e && e.code) || 'AI_ERROR', error: String((e && e.message) || e) };
      });
    }
  };

  // 页脚与弹窗里"本机 SQLite"的说法在网页版不成立，换成浏览器存储
  function patchCopy() {
    var note = document.getElementById('storage-note');
    if (note) note.textContent = '数据保存在本机浏览器，不上传服务器';
    var dbBtn = document.querySelector('[data-action="show-db-location"]');
    if (dbBtn) dbBtn.style.display = 'none';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', patchCopy);
  else patchCopy();
})();
