/* 同行 · 界面与交互 */
(function () {
  'use strict';
  var D = window.TX_DATA, TX = window.TX;
  // 网页版由 web-adapter.js 打标记；桌面端为 false，文案按环境分别说明
  var IS_WEB = !!window.TX_WEB;
  var app = document.getElementById('app');
  var toastEl = document.getElementById('toast');
  var modalRoot = document.getElementById('modal-root');
  var fileInput = document.getElementById('import-file');

  var state = {
    view: 'home', roomCode: null, drafts: {}, selected: {},
    activeTab: 'timeline', viewingVersion: null, recFilter: 'all', bulkWish: null,
    generating: false, generatingLabel: '', genError: null, aiNotice: '',
    map: null, mapLoading: false, mapFailed: false, mapDone: false,
    budget: { totalBudget: 12000, people: 2, days: 5, originCity: '', cities: ['成都', '杭州', '西安'], interests: [] },
    budgetResult: null,
    amap: { keySet: false, key: '', status: 'idle', msg: '', cache: {}, calls: 0 }
  };

  /* ---------- 工具 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return '¥' + Math.round(n || 0).toLocaleString('zh-CN'); }
  function fmtDur(m) {
    m = Math.max(1, Math.round(m || 0));
    return m < 60 ? m + ' 分钟' : Math.floor(m / 60) + ' 小时' + (m % 60 ? ' ' + (m % 60) + ' 分' : '');
  }
  function ts(t) {
    var d = new Date(t);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function toast(msg, err) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function () { toastEl.className = 'toast'; }, 2600);
  }
  function showModal(html) {
    modalRoot.innerHTML = '<div class="modal-mask" data-action="modal-mask"><div class="modal">' + html + '</div></div>';
  }
  function closeModal() { modalRoot.innerHTML = ''; }
  function copyText(text, msg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(msg || '已复制'); }
      catch (e) { toast('复制失败，请手动复制', true); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg || '已复制'); }).catch(fallback);
    } else fallback();
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  /* ---------- 草稿 ---------- */
  function seedForm(f, name) {
    f = TX.clone(f || TX.emptyForm());
    f.name = f.name || name || '我';
    if (!Array.isArray(f.wishes) || !f.wishes.length) f.wishes = [''];
    if (!Array.isArray(f.interests)) f.interests = [];
    if (!f.tripType) f.tripType = '同城打卡';
    if (f.returnToStart === undefined) f.returnToStart = true;
    return f;
  }
  function soloDraft() {
    var k = 'solo';
    if (!state.drafts[k]) state.drafts[k] = seedForm(TX.store().solo.form, '我');
    return { key: k, form: state.drafts[k] };
  }
  function roomDraft(room) {
    var m = TX.memberByMe(room);
    var k = 'room:' + room.code + ':' + (m ? m.id : TX.myId(room.code));
    if (!state.drafts[k]) state.drafts[k] = seedForm(m && m.form, m && m.name);
    return { key: k, form: state.drafts[k], me: m };
  }
  function selKey(target, plan) { return target + ':' + plan.version; }
  function getSel(k) { return state.selected[k] || (state.selected[k] = {}); }

  /* ---------- 模式 A：预算推荐目的地 ---------- */
  function renderBudget() {
    var b = state.budget;
    var r = state.budgetResult;
    var cityPills = D.CITY_NAMES.map(function (c) {
      return '<button type="button" class="interest-pill ' + (b.cities.indexOf(c) >= 0 ? 'on' : '') +
        '" data-action="budget-city" data-value="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
    var interests = D.INTERESTS.map(function (it) {
      return '<button type="button" class="interest-pill ' + (b.interests.indexOf(it) >= 0 ? 'on' : '') +
        '" data-action="budget-interest" data-value="' + esc(it) + '">' + esc(it) + '</button>';
    }).join('');
    var resultHTML = '';
    if (r) {
      if (!r.ok) {
        resultHTML = '<div class="card"><div class="rec-dismissed">' + esc(r.error) + '</div></div>';
      } else {
        var p = r.plan;
        resultHTML = [
          '<div class="card">',
          '  <div class="section-title"><h3>按预算推荐的结果</h3><span class="sub">人均上限 ' + money(p.perPersonCap) + ' · ' + p.days + ' 天</span></div>',
          '  <div class="rec-intro">' + esc(p.note) + ' 估算合计 ' + money(p.spent) +
            (p.remaining ? '，还剩 ' + money(p.remaining) : '') + '。推荐按价值与预算匹配度排序。</div>',
          '  <div class="budget-result-grid">' + p.cities.map(function (c, i) {
            return '<div class="budget-city ' + (i === 0 ? 'primary' : '') + '">' +
              '<div class="bc-rank">' + (i === 0 ? '首选' : '备选 ' + i) + '</div>' +
              '<h4>' + esc(c.city) + '</h4>' +
              '<div class="bc-tags"><span class="chip gray">' + c.spotCount + ' 个可玩</span>' +
              (c.interestHits ? '<span class="chip">' + c.interestHits + ' 处合口味</span>' : '') + '</div>' +
              '<p>' + esc(c.reason) + '</p>' +
              '<div class="bc-cost"><div><span>单人估算</span><b>' + money(c.estimate) + '</b></div>' +
              '<div><span>住宿/天</span><b>' + money(c.hotel) + '</b></div>' +
              (c.rail ? '<div><span>往返城际</span><b>' + money(c.rail) + '</b></div>' : '') + '</div>' +
              '<div class="bc-highlights">亮点：' + esc(c.highlights.join('、')) + '</div></div>';
          }).join('') + '</div>',
          '  <div class="budget-result-actions">' +
            '<button class="btn btn-primary" data-action="budget-apply">按这个结果生成完整路线</button>' +
            '<button class="btn btn-ghost" data-action="budget-copy">复制推荐文本</button></div>',
          '</div>',
          (p.overBudgetCities && p.overBudgetCities.length || (p.alternatives && p.alternatives.length))
            ? '<div class="card"><div class="section-title"><h3>没选的原因</h3></div><div class="rec-intro">' +
              (p.overBudgetCities && p.overBudgetCities.length
                ? '<div style="margin-bottom:8px"><b>超出人均上限</b>：' + p.overBudgetCities.map(function (c) {
                  var pc = p.alternatives.concat(p.cities).filter(function (x) { return x.city === c; })[0];
                  return esc(c) + (pc ? '（单人约 ' + money(pc.estimate) + '）' : '');
                }).join('、') + '</div>' : '') +
              (p.alternatives && p.alternatives.length
                ? '<div><b>其他备选</b>：' + p.alternatives.map(function (c) {
                  return esc(c.city) + '（单人约 ' + money(c.estimate) + (c.affordable ? '，预算内' : '，略超预算') + '）';
                }).join(' · ') + '</div>' : '') +
              '</div></div>'
            : ''
        ].join('');
      }
    }
    app.innerHTML = [
      '<div class="subnav"><button class="btn btn-ghost btn-sm" data-action="go-home">← 首页</button>' +
      '<span class="subnav-title">还没想好去哪？按预算挑</span></div>',
      '<section class="budget-hero">',
      '  <h1>给我预算，我替你挑地方</h1>',
      '  <p>填上总预算、人数和几个候选城市，算法按人均上限筛掉玩不起的地方，再从剩下的里挑出最值得去的组合，直接给你能出发的方案。</p>',
      '</section>',
      '<div class="budget-layout">',
      '  <div class="card">',
      '    <div class="section-title"><h3>你的条件</h3></div>',
      '    <div class="form-grid">',
      '      <div class="form-row"><label class="field-label">总预算（元）<span class="req">*</span></label>',
      '        <input class="input" type="number" min="100" step="500" data-field="budget-total" value="' + b.totalBudget + '"></div>',
      '      <div class="form-row"><label class="field-label">人数</label>',
      '        <input class="input" type="number" min="1" max="20" data-field="budget-people" value="' + b.people + '"></div>',
      '    </div>',
      '    <div class="form-grid">',
      '      <div class="form-row"><label class="field-label">计划天数</label>',
      '        <input class="input" type="number" min="1" max="14" data-field="budget-days" value="' + b.days + '"></div>',
      '      <div class="form-row"><label class="field-label">从哪出发 <span class="tiny muted" style="font-weight:400">（选填，城市名）</span></label>',
      '        <input class="input" data-field="budget-origin" value="' + esc(b.originCity) + '" placeholder="如 上海" list="city-list"></div>',
      '    </div>',
      '    <div class="form-row"><label class="field-label">候选城市 <span class="tiny muted" style="font-weight:400">（点选，可多选）</span></label>',
      '      <div class="interest-grid">' + cityPills + '</div></div>',
      '    <div class="form-row"><label class="field-label">偏好 <span class="tiny muted" style="font-weight:400">（影响推荐排序）</span></label>',
      '      <div class="interest-grid">' + interests + '</div></div>',
      '    <button class="btn btn-primary" data-action="budget-recommend">按预算推荐 <span class="ic">→</span></button>',
      '    <div class="hint">费用是规则估算：住宿按城市均价，城际按高铁单价，另含门票与餐饮。实际价格以购票平台为准。</div>',
      '  </div>',
      '  <div class="budget-results">' + (resultHTML || '<div class="empty-state"><div class="es-icon">🧭</div><h3>还没有推荐结果</h3><p>左边填好条件，点「按预算推荐」就能看到该去哪几座城市。</p></div>') + '</div>',
      '</div>',
      '<datalist id="city-list">' + D.CITY_NAMES.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join('') + '</datalist>'
    ].join('');
  }
  function collectBudgetForm() {
    function val(field) { var el = document.querySelector('[data-field="' + field + '"]'); return el ? el.value : ''; }
    state.budget.totalBudget = TX.num(val('budget-total'), 12000);
    state.budget.people = TX.num(val('budget-people'), 2);
    state.budget.days = TX.num(val('budget-days'), 5);
    state.budget.originCity = String(val('budget-origin') || '').trim();
  }
  function doBudgetRecommend() {
    collectBudgetForm();
    var r = TX.recommendDestinations(state.budget);
    state.budgetResult = r;
    render();
    if (r.ok) toast('按预算挑出了 ' + r.plan.cities.length + ' 座城市');
  }
  function budgetResultText() {
    var r = state.budgetResult;
    if (!r || !r.ok) return '';
    var p = r.plan;
    return ['【同行 · 预算推荐】', '总预算 ' + money(p.total) + ' · ' + p.people + ' 人 · ' + p.days + ' 天 · 人均上限 ' + money(p.perPersonCap), '']
      .concat(p.cities.map(function (c, i) {
        return (i + 1) + '. ' + c.city + '：单人约 ' + money(c.estimate) + '（住宿 ' + money(c.hotel) + '/晚' +
          (c.rail ? '，往返城际 ' + money(c.rail) : '') + '）\n   ' + c.reason + '\n   亮点：' + c.highlights.join('、');
      }))
      .concat(['', '估算合计 ' + money(p.spent), '※ 费用为规则估算，出行前请以实时价格为准。']).join('\n');
  }
  async function applyBudgetResult() {
    var r = state.budgetResult;
    if (!r || !r.ok || !r.plan.cities.length) { toast('请先生成推荐结果', true); return; }
    var p = r.plan;
    var first = p.cities[0];
    var others = p.cities.slice(1).map(function (c) { return c.city; });
    var startCity = String(state.budget.originCity || '').trim();
    var cross = others.length > 0 || (!!startCity && startCity !== first.city) || !first.highlights.length;
    var f = TX.emptyForm();
    f.name = '我';
    f.days = p.days;
    f.budget = p.perPersonCap;
    f.interests = state.budget.interests.slice();
    f.origin = startCity || first.city;
    f.destination = first.city;
    if (cross) {
      // 多城：首城作目的地，其余城市作愿望点串成城际顺序；单城但途经另一出发城市时同样按跨城走
      f.tripType = '跨城旅行';
      f.wishes = others.length ? others : first.highlights.slice(0, 3);
    } else {
      // 单城：按同城多点打卡排环线，推荐亮点直接带入愿望清单
      f.tripType = '同城打卡';
      f.wishes = first.highlights.slice(0, 4);
    }
    state.drafts.solo = seedForm(f, '我');
    state.view = 'solo';
    state.viewingVersion = null;
    state.selected = {};
    state.activeTab = 'timeline';
    state.recFilter = 'all';
    state.genError = null; state.aiNotice = '';
    render();
    var res = await runPlanFlow('solo', {
      reason: '按预算推荐生成路线（AI 规划）',
      successText: function (plan) { return '已按预算推荐，由 AI 规划生成 V' + plan.version + ' 完整路线'; }
    });
    if (res && res.ok) {
      state.drafts.solo = seedForm(TX.store().solo.form || state.drafts.solo, '我');
      render();
    }
  }

  /* ---------- 首页 ---------- */
  function renderHome() {
    var rooms = TX.allRooms();
    app.innerHTML = [
      '<section class="hero">',
      '  <div>',
      '    <span class="eyebrow">Tongxing · Trip Planner</span>',
      '    <h1>一个人说走就走，<br><em>一群人也能定下来</em></h1>',
      '    <p class="lead">同城就把想去的景点、打卡点、好吃的店串成一条少走回头路的环线，跨城就把几座城市连起来。填好起点和清单，先后顺序、每段怎么走、花多少钱都给你排好，最后还能回到出发地。</p>',
      '    <div class="hero-actions">',
      '      <button class="btn btn-primary btn-lg" data-action="mode-budget">没想好去哪，按预算推荐 <span class="ic">→</span></button>',
      '      <button class="btn btn-sun btn-lg" data-action="mode-solo">已有目的地，自己出发 <span class="ic">→</span></button>',
      '    </div>',
      '    <div class="hero-stats">',
      '      <div><strong>单人 / 多人</strong><span>两种模式都完整</span></div>',
      '      <div><strong>V1 → Vn</strong><span>方案跟着人一起迭代</span></div>',
      '      <div><strong>顺路推荐</strong><span>加不加，自己决定</span></div>',
      '    </div>',
      '  </div>',
      '  <div class="hero-art">',
      '    <svg viewBox="0 0 480 350" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">',
      '      <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8f5f1"/><stop offset="1" stop-color="#fdf3de"/></linearGradient>',
      '      <linearGradient id="hill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd0c2"/><stop offset="1" stop-color="#6fb3a3"/></linearGradient></defs>',
      '      <rect width="480" height="350" fill="url(#sky)"/>',
      '      <circle cx="392" cy="72" r="30" fill="#f7c873" opacity=".9"/>',
      '      <path d="M0 250 Q90 190 170 240 T340 215 T480 240 L480 350 L0 350Z" fill="#cfe7de"/>',
      '      <path d="M0 292 Q120 230 230 280 T480 262 L480 350 L0 350Z" fill="url(#hill)" opacity=".55"/>',
      '      <path d="M42 292 C110 262 132 276 186 226 S276 172 330 190 S414 128 452 118" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".8"/>',
      '      <path d="M42 292 C110 262 132 276 186 226 S276 172 330 190 S414 128 452 118" fill="none" stroke="#0f766e" stroke-width="3" stroke-dasharray="9 9" stroke-linecap="round"/>',
      '      <g fill="#fff" stroke="#0f766e" stroke-width="3"><circle cx="42" cy="292" r="9"/><circle cx="186" cy="226" r="9"/><circle cx="330" cy="190" r="9"/><circle cx="452" cy="118" r="9"/></g>',
      '      <circle cx="258" cy="204" r="8" fill="#f0a500" stroke="#fff" stroke-width="3"/>',
      '      <g fill="#0f766e" opacity=".55"><path d="M96 268l7-18 7 18z"/><path d="M112 268l6-15 6 15z"/><path d="M392 232l7-18 7 18z"/></g>',
      '      <g fill="#fff" opacity=".85"><ellipse cx="82" cy="72" rx="28" ry="9"/><ellipse cx="102" cy="66" rx="18" ry="8"/><ellipse cx="270" cy="52" rx="22" ry="7"/></g>',
      '    </svg>',
      '    <div class="art-tag t1">📍 <b>起点</b> → … → 回到起点</div>',
      '    <div class="art-tag t2">✨ 顺路 <b>+1 个好地方</b></div>',
      '    <div class="art-tag t3">👥 房间 <b>V2 已更新</b></div>',
      '  </div>',
      '</section>',
      '<section class="mode-grid three">',
      '  <button class="mode-card featured" data-action="mode-budget">',
      '    <div class="mode-icon">💡</div><h3>没想好去哪</h3>',
      '    <p>只给预算、人数和几个候选城市，算法替你挑出预算内最值得去的组合，直接生成完整路线。</p>',
      '    <span class="mode-go">按预算挑地方 →</span>',
      '  </button>',
      '  <button class="mode-card" data-action="mode-solo">',
      '    <div class="mode-icon">🎒</div><h3>自己出发</h3>',
      '    <p>同城打卡、跨城旅行都能排。填好起点和想去的地方，系统排出游玩顺序与每段走法，还会推荐没写进清单的好地方。</p>',
      '    <span class="mode-go">开始规划 →</span>',
      '  </button>',
      '  <button class="mode-card sun" data-action="mode-multi">',
      '    <div class="mode-icon">🧭</div><h3>和同伴一起</h3>',
      '    <p>建房间、发邀请码，每人填自己想去的点和预算，合并成一条共同路线。谁都能生成方案，后来的人还能让方案继续迭代。</p>',
      '    <span class="mode-go">创建房间 →</span>',
      '  </button>',
      '</section>',
      '<section class="home-lower">',
      '  <div class="card">',
      '    <div class="section-title"><h3>已有邀请码？直接进房间</h3><span class="sub">6 位字符</span></div>',
      '    <div class="join-box">',
      '      <input id="join-code" class="input" placeholder="如 A7K2M9" maxlength="6" autocomplete="off">',
      '      <input id="join-name" class="input" placeholder="你的昵称" maxlength="12" style="max-width:130px">',
      '      <button class="btn btn-primary" data-action="join-room">加入</button>',
      '    </div>',
      '    <div class="hint">同一台电脑想演示多人协作，可以在房间页点「新标签页以同伴身份加入」。</div>',
      '    <div class="divider"></div>',
      '    <button class="btn btn-ghost btn-sm" data-action="import-room">导入房间快照 (.json)</button>',
      '  </div>',
      '  <div class="card">',
      '    <div class="section-title"><h3>我的房间</h3><span class="sub">' + rooms.length + ' 个</span></div>',
      rooms.length ? rooms.slice(0, 4).map(function (r) {
        var submitted = r.members.filter(function (m) { return m.submittedAt; }).length;
        return '<div class="room-item"><div><span class="r-code">' + esc(r.code) + '</span>' +
          '<div class="tiny muted">' + r.members.length + ' 位成员 · 已提交 ' + submitted + ' · ' +
          (r.plans.length ? 'V' + r.plans.length + ' 方案' : '尚未生成') + '</div></div>' +
          '<button class="btn btn-soft btn-sm" data-action="open-room" data-code="' + esc(r.code) + '">进入 →</button></div>';
      }).join('') : '<div class="tiny muted" style="padding:8px 0 14px">还没有房间。点上面的「和同伴一起」创建一个。</div>',
      '    <ul class="feature-list" style="margin-top:16px">',
      '      <li><span><b>先到先生成</b>，不用等所有人填完</span></li>',
      '      <li><span><b>版本不覆盖</b>，V1 / V2 / V3 都能回看</span></li>',
      '      <li><span><b>差异一眼可见</b>：谁来了、多了哪几站、预算变了多少</span></li>',
      '    </ul>',
      '  </div>',
      '</section>'
    ].join('');
  }

  /* ---------- 表单 ---------- */
  function formHTML(f, key, opts) {
    opts = opts || {};
    var local = (f.tripType || '同城打卡') === '同城打卡';
    var cityObj = D.findCity(f.destination) || D.isCityName(f.destination);
    var poiNames = local && cityObj
      ? D.spotsForCity(cityObj.name).filter(function (s) { return s.real; })
        .map(function (s) { return s.name; }).slice(0, 80)
      : [];
    var listId = local ? 'poi-list' : 'city-list';
    var wishPlaceholder = local ? '景点 / 打卡点 / 想吃的店，如 宽窄巷子' : '例如：西湖、灵隐寺';
    var wishes = (f.wishes && f.wishes.length ? f.wishes : ['']).map(function (w, i) {
      return '<div class="wish-row"><input class="input" data-field="wish" data-index="' + i + '" data-form-key="' + esc(key) +
        '" value="' + esc(w) + '" placeholder="' + esc(wishPlaceholder) + '" list="' + listId + '">' +
        '<button class="icon-btn" data-action="remove-wish" data-form-key="' + esc(key) + '" data-index="' + i + '" title="删除">×</button></div>';
    }).join('');
    var interests = D.INTERESTS.map(function (it) {
      return '<button type="button" class="interest-pill ' + ((f.interests || []).indexOf(it) >= 0 ? 'on' : '') +
        '" data-action="toggle-interest" data-form-key="' + esc(key) + '" data-value="' + esc(it) + '">' + esc(it) + '</button>';
    }).join('');
    var seg = function (name, pairs, cur) {
      return '<div class="mini-seg">' + pairs.map(function (pr) {
        return '<button type="button" class="' + (String(cur) === String(pr[0]) ? 'on' : '') +
          '" data-action="set-seg" data-form-key="' + esc(key) +
          '" data-seg="' + name + '" data-value="' + esc(pr[0]) + '">' + esc(pr[1]) + '</button>';
      }).join('') + '</div>';
    };
    return [
      '<div class="mode-switch"><label class="field-label">这次怎么玩</label>',
      seg('tripType', [['同城打卡', '🏙 同城多点打卡'], ['跨城旅行', '🚄 跨城旅行']], f.tripType || '同城打卡'),
      '<div class="mode-note ' + (local ? 'local' : '') + '">' +
      (local ? '<b>同城打卡</b>：就在一座城市里，把想去的景点、著名打卡点、好吃的店串成一条少走回头路的路线，默认最后回到起点。'
        : '<b>跨城旅行</b>：把多个城市的目的地与愿望地点，按地理顺序串成一条单向行程。') +
      '</div></div>',
      '<div class="form-row"><label class="field-label">' + (opts.roomMode ? '你在房间里的昵称' : '怎么称呼你') + '</label>',
      '  <input class="input" data-field="name" data-form-key="' + esc(key) + '" value="' + esc(f.name) + '" maxlength="12" placeholder="例如：小林"></div>',
      '<div class="form-grid">',
      '  <div class="form-row"><label class="field-label">' + (local ? '这次从哪出发' : '出发地') + '<span class="req">*</span></label>',
      '    <input class="input" data-field="origin" data-form-key="' + esc(key) + '" value="' + esc(f.origin) +
      '" placeholder="' + (local ? '如 春熙路 / 成都东站 / 酒店名' : '城市名，如 上海') + '" list="' + listId + '"></div>',
      '  <div class="form-row"><label class="field-label">' + (local ? '在哪个城市玩' : '目的地') + '<span class="req">*</span></label>',
      '    <input class="input" data-field="destination" data-form-key="' + esc(key) + '" value="' + esc(f.destination) +
      '" placeholder="' + (local ? '城市名，如 成都' : '城市或景点，如 成都') + '" list="city-list"></div>',
      '</div>',
      '<div class="form-row"><label class="field-label">最后要不要回到起点</label>',
      seg('returnToStart', [['true', '↩ 回到出发地'], ['false', '→ 最后一站结束']], f.returnToStart !== false) + '</div>',
      '<div class="form-row"><label class="field-label">想去的地方 <span class="tiny muted" style="font-weight:400">（可添加多个）</span></label>',
      wishes,
      '  <div class="wish-tools"><button class="btn btn-ghost btn-sm" data-action="add-wish" data-form-key="' + esc(key) + '">+ 再加一个</button>' +
      '    <button class="btn btn-ghost btn-sm" data-action="bulk-wish" data-form-key="' + esc(key) + '">批量粘贴</button></div>',
      state.bulkWish === key
        ? '<textarea class="input bulk-ta" data-field="bulk" data-form-key="' + esc(key) +
          '" placeholder="一行一个地点，也可以用逗号或顿号分隔&#10;例如：&#10;宽窄巷子&#10;人民公园&#10;陈麻婆豆腐"></textarea>' +
          '<button class="btn btn-sun btn-sm" data-action="apply-bulk" data-form-key="' + esc(key) + '">加入清单</button>'
        : '',
      '  <div class="hint">' + (local
        ? '景点、打卡点、想吃的店都能填；AI 会排出先后顺序、每天怎么分和每站的玩法。'
        : '没想好也没关系，生成后会给你几个顺路的建议。') + '</div>',
      '</div>',
      '<div class="form-grid">',
      '  <div class="form-row"><label class="field-label">人均预算（元）<span class="req">*</span></label>',
      '    <input class="input" type="number" min="100" step="100" data-field="budget" data-form-key="' + esc(key) + '" value="' + esc(f.budget) + '"></div>',
      '  <div class="form-row"><label class="field-label">计划天数</label>',
      '    <input class="input" type="number" min="1" max="14" data-field="days" data-form-key="' + esc(key) + '" value="' + esc(f.days) + '"></div>',
      '</div>',
      local ? '<div class="hint">点太多一天走不完时，AI 会按停留时长与片区均衡拆成几天，每天各自从起点出发并回到起点。</div>' : '',
      '<div class="form-row"><label class="field-label">感兴趣的类型 <span class="tiny muted" style="font-weight:400">（用于顺路推荐）</span></label>',
      '  <div class="interest-grid">' + interests + '</div></div>',
      '<div class="form-grid">',
      '  <div class="form-row"><label class="field-label">交通方式</label>' +
      seg('transport', [['公共交通', '公共交通'], ['自驾', '自驾']], f.transport) + '</div>',
      '  <div class="form-row"><label class="field-label">行程节奏</label>' +
      seg('pace', [['宽松', '宽松'], ['紧凑', '紧凑']], f.pace) + '</div>',
      '</div>',
      '<div class="form-row"><label class="field-label">出发日期 <span class="tiny muted" style="font-weight:400">（选填）</span></label>',
      '  <input class="input" type="date" data-field="date" data-form-key="' + esc(key) + '" value="' + esc(f.date) + '"></div>',
      '<datalist id="city-list">' + D.CITY_NAMES.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join('') + '</datalist>',
      '<datalist id="poi-list">' + poiNames.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>'
    ].join('');
  }

  /* ---------- 单人页 ---------- */
  function renderSolo() {
    var d = soloDraft(), plans = TX.store().solo.plans;
    var current = pickVersion(plans, 'solo');
    app.innerHTML = [
      '<div class="page-head">',
      '  <button class="back-link" data-action="go-home">← 返回首页</button>',
      '  <h1>自己出发 🎒</h1>',
      '  <p>填好偏好生成路线，再看要不要把顺路的好地方加进来。修改后可以重新生成，历史方案都会留着。</p>',
      '</div>',
      '<div class="work-grid">',
      '  <div class="left-col">',
      '    <div class="card">',
      '      <div class="section-title"><h3>我的出行偏好</h3><span class="sub">单人</span></div>',
      formHTML(d.form, d.key, { roomMode: false }),
      '      <div class="divider"></div>',
      state.generating
        ? '<button class="btn btn-primary btn-block btn-lg" disabled>🤖 AI 正在规划行程…</button>'
        : '<button class="btn btn-primary btn-block btn-lg" data-action="generate" data-target="solo">' +
          (plans.length ? '让 AI 重新规划路线' : '生成旅行路线（AI 规划）') + ' <span class="ic">→</span></button>',
      plans.length ? '<button class="btn btn-ghost btn-sm btn-block" style="margin-top:9px" data-action="reset-solo">清空并重来</button>' : '',
      '    </div>',
      '  </div>',
      '  <div class="right-col">',
      renderPlanArea(current, plans, 'solo', [{ id: 'solo', name: d.form.name || '我' }]),
      '  </div>',
      '</div>'
    ].join('');
    afterRender(current);
  }

  /* ---------- 房间页 ---------- */
  function renderRoom() {
    var room = TX.getRoom(state.roomCode);
    if (!room) { state.view = 'home'; renderHome(); toast('房间不存在', true); return; }
    var d = roomDraft(room);
    var me = d.me;
    var submitted = room.members.filter(function (m) { return m.submittedAt; }).length;
    var pct = room.members.length ? Math.round(submitted / room.members.length * 100) : 0;
    var plans = room.plans;
    var current = pickVersion(plans, room.code);
    var need = TX.needsUpdate(room);
    var members = room.members.map(function (m) {
      var isMe = me && m.id === me.id;
      var sub = m.submittedAt && m.form
        ? (m.form.destination || '未填目的地') + ' · ' + money(m.form.budget) + ' · ' + m.form.days + '天'
        : '还没提交偏好';
      return '<div class="member-item ' + (isMe ? 'me' : '') + '">' +
        '<span class="avatar">' + esc((m.name || '伴').slice(0, 1)) + '</span>' +
        '<div style="min-width:0"><div class="m-name">' + esc(m.name) + (isMe ? ' <span class="tiny muted">（我）</span>' : '') +
        (room.ownerId === m.id ? ' <span class="chip gray" style="padding:1px 7px">房主</span>' : '') + '</div>' +
        '<div class="m-sub">' + esc(sub) + '</div></div>' +
        '<div class="m-state">' + (m.submittedAt ? '<span class="chip">已提交</span>' : '<span class="chip gray">待填写</span>') + '</div></div>';
    }).join('');
    var btnLabel = !plans.length ? '生成路线方案（AI 规划）' : (need ? '更新方案（含新成员）' : '让 AI 重新规划方案');

    app.innerHTML = [
      '<div class="page-head">',
      '  <button class="back-link" data-action="go-home">← 返回首页</button>',
      '  <h1>和同伴一起 🧭</h1>',
      '  <p>每人填自己的目的地与预算；谁都能生成方案，后加入的人会让方案继续迭代。</p>',
      '</div>',
      '<div class="room-bar">',
      '  <div><div class="rb-label">房间邀请码</div><div class="rb-code">' + esc(room.code) + '</div>',
      '    <div class="rb-meta">' + room.members.length + ' 位成员 · 已提交 ' + submitted + ' 份 · ' +
      (plans.length ? '当前 V' + plans.length : '尚未生成方案') +
      (room.status === 'locked' ? ' · 已锁定' : '') + '</div></div>',
      '  <div class="rb-actions">',
      '    <button class="btn btn-sm" data-action="copy-code">复制邀请码</button>',
      '    <button class="btn btn-sm btn-sun" data-action="new-tab-join">新标签页以同伴身份加入</button>',
      '    <button class="btn btn-sm" data-action="export-room">导出房间快照</button>',
      '    <button class="btn btn-sm" data-action="toggle-lock">' + (room.status === 'locked' ? '解锁房间' : '锁定房间') + '</button>',
      '  </div>',
      '</div>',
      need && plans.length ? '<div class="update-banner" style="margin-top:18px">🔔 有新成员提交或更新了偏好，方案可以迭代了。' +
        '<button class="btn btn-sun btn-sm" data-action="generate" data-target="room">立即更新方案 →</button></div>' : '',
      '<div class="work-grid" style="margin-top:18px">',
      '  <div class="left-col">',
      '    <div class="card">',
      '      <div class="section-title"><h3>房间成员</h3><span class="sub">' + submitted + '/' + room.members.length + ' 已提交</span></div>',
      '      <div class="progress-track"><i style="width:' + pct + '%"></i></div>',
      '      <div class="hint" style="margin-bottom:14px">不用等齐人，只要有 1 位成员提交就能先出 V1。</div>',
      '      <div class="member-list">' + members + '</div>',
      '      <div class="divider"></div>',
      '      <div class="row wrap"><button class="btn btn-ghost btn-sm" data-action="copy-link">复制邀请链接</button>' +
      '        <button class="btn btn-ghost btn-sm" data-action="import-room">导入快照</button>' +
      '        <button class="btn btn-danger btn-sm" data-action="delete-room">删除房间</button></div>',
      '    </div>',
      '    <div class="card">',
      '      <div class="section-title"><h3>我的偏好</h3><span class="sub">' + esc(me ? me.name : '成员') + '</span></div>',
      formHTML(d.form, d.key, { roomMode: true }),
      '      <div class="divider"></div>',
      '      <button class="btn btn-soft btn-block" data-action="save-form">保存我的偏好</button>',
      (state.generating
        ? '<button class="btn btn-primary btn-block btn-lg" style="margin-top:9px" disabled>🤖 AI 正在规划行程…</button>'
        : '<button class="btn btn-primary btn-block btn-lg" style="margin-top:9px" data-action="generate" data-target="room">' +
          btnLabel + ' <span class="ic">→</span></button>'),
      '      <div class="hint">生成时会自动保存你当前填写的内容，方案会合并房间里所有已提交成员的目的地。</div>',
      '    </div>',
      '  </div>',
      '  <div class="right-col">',
      renderPlanArea(current, plans, room.code, room.members),
      '  </div>',
      '</div>'
    ].join('');
    afterRender(current);
  }

  function pickVersion(plans, target) {
    if (!plans || !plans.length) return null;
    if (state.viewingVersion == null) return plans[plans.length - 1];
    return plans.filter(function (p) { return p.version === state.viewingVersion; })[0] || plans[plans.length - 1];
  }
  function renderEmpty(isRoom) {
    return '<div class="card"><div class="empty-state">' +
      '<div class="es-icon">🤖</div><h3>还没有 AI 规划的路线</h3>' +
      '<p>' + (isRoom ? '房间里只要有人提交了偏好，点「生成路线方案」，AI 会综合所有人填的目的地、天数、预算和口味，决定去哪些点、先去哪、每天怎么分。' :
        '把左边的表填好，点「生成旅行路线」，AI 会决定去哪些点、先去哪、每天怎么分，并写出每站玩法；交通与费用由程序按坐标核算。') + '</p>' +
      '<div class="ai-key-hint">AI 规划是生成路线的核心步骤：先在顶部「AI 设置」填你自己的 AI 密钥才能开始。</div>' +
      '<button class="btn btn-primary" data-action="generate" data-target="' + (isRoom ? 'room' : 'solo') + '">用 AI 规划路线 →</button>' +
      '</div></div>';
  }

  function renderAIErrorCard(target) {
    var e = state.genError;
    if (!e) return '';
    var isKey = isKeyError(e.code);
    return '<div class="card ai-card ai-fail-card"><div class="card" style="border:0;box-shadow:none;padding:0;margin:0"><div class="ai-empty error">' +
      '<div class="es-icon">⚠️</div><div><b>AI 路线规划没有完成</b>' +
      '<p>' + esc(e.message || '未知错误') + '</p>' +
      '<p class="tiny">' + (isKey
        ? 'AI 是路线的核心规划引擎：没有可用密钥就无法生成新路线。已填写的表单与已有方案都保留。'
        : 'AI 没有返回可用行程，所以没有生成新路线，也不会用固定规则悄悄替代。已填写的表单与已有方案都保留。') + '</p></div>' +
      '<div class="ai-actions"><button class="btn btn-primary btn-sm" data-action="generate" data-target="' + esc(target) + '">重试 AI 规划</button>' +
      '<button class="btn btn-ghost btn-sm" data-action="ai-settings">' + (isKey ? '去填 AI 密钥' : '检查 AI 设置') + '</button></div></div></div></div>';
  }

  /* ---------- 方案区 ---------- */
  function renderPlanArea(plan, plans, target, members) {
    var head = '';
    if (state.generating) {
      head = '<div class="card ai-card"><div class="ai-empty loading"><div class="ai-spin"></div><div><b>AI 正在规划这条路线…</b>' +
        '<p>' + esc(state.generatingLabel || '正在综合清单、候选地点、距离、天数与预算，决定去哪些点、先去哪、每天怎么分，并写出每站玩法。') + '</p>' +
        '<p class="tiny">AI 规划是核心步骤；完成后程序会按坐标核算每段交通与费用，并生成一个新版本。</p></div></div></div>';
    } else if (state.genError) {
      head = renderAIErrorCard(target);
    }
    if (!plan) return head || renderEmpty(target !== 'solo');
    return head + renderPlanCard(plan, target, members) +
      renderAICard(plan) +
      renderTransportCard(plan) +
      renderRecCard(plan, target) +
      renderCityGuideCard(plan) +
      renderVersionCard(plans, target) +
      renderDiffCard(plan);
  }
  /* ---------- AI 行程规划与解读 ---------- */
  function renderAICard(plan) {
    var ai = plan.aiInsight;
    var title = '<div class="section-title"><h3>🤖 AI 行程规划与解读</h3>' +
      '<span class="sub">' + (ai ? esc(ai.model || 'AI') + ' · ' + ts(ai.generatedAt) + ' · 由 AI 决定顺序与分天' : '核心规划能力') + '</span></div>';
    if (ai) {
      var rhythm = (ai.dayRhythm || []).map(function (d) {
        return '<div class="ai-day"><b>' + esc(d.day || '') + '</b><span>' + esc(d.text || '') + '</span></div>';
      }).join('');
      var tips = (ai.stopTips || []).map(function (t) {
        return '<div class="ai-tip"><div class="at-name">' + esc(t.name || '') +
          (t.time ? '<span class="chip gray">' + esc(t.time) + '</span>' : '') + '</div>' +
          '<div class="at-text">' + esc(t.tip || '') + '</div></div>';
      }).join('');
      var advice = [
        ai.recommendationAdvice ? ['推荐怎么选', ai.recommendationAdvice] : null,
        ai.budgetAdvice ? ['预算建议', ai.budgetAdvice] : null,
        ai.groupAdvice ? ['同行协调', ai.groupAdvice] : null
      ].filter(Boolean).map(function (a) {
        return '<div class="ai-advice"><b>' + esc(a[0]) + '</b><span>' + esc(a[1]) + '</span></div>';
      }).join('');
      return '<div class="card ai-card">' + title +
        '<div class="ai-overview">' + esc(ai.overview || '') + '</div>' +
        (rhythm ? '<div class="ai-block"><h4>每天怎么玩</h4>' + rhythm + '</div>' : '') +
        (tips ? '<div class="ai-block"><h4>站点玩法与衔接</h4><div class="ai-tips">' + tips + '</div></div>' : '') +
        (advice ? '<div class="ai-block"><h4>可执行建议</h4>' + advice + '</div>' : '') +
        '<div class="ai-foot"><span>顺序、分天与站点取舍由 AI 规划；交通里程与费用由程序按坐标核算。</span>' +
        '<button class="btn btn-ghost btn-sm" data-action="generate">让 AI 重新规划</button></div></div>';
    }
    // 旧版本用规则生成的方案没有 AI 规划内容：不假装是 AI 生成，引导重新规划
    return '<div class="card ai-card">' + title +
      (state.aiNotice ? '<div class="ai-notice">' + esc(state.aiNotice) + '</div>' : '') +
      '<div class="ai-empty"><div class="es-icon">🤖</div><div><b>这个版本没有经过 AI 规划</b>' +
      '<p>它是旧版本用固定规则生成的。当前版本生成路线必须由 AI 决定顺序、分天与站点取舍，点下面按钮让 AI 重新规划出一个新版本；旧版本仍可在「方案版本」里回看。</p></div>' +
      '<button class="btn btn-primary btn-sm" data-action="generate">让 AI 重新规划</button></div></div>';
  }

  function sourceLabel(s) {
    return { origin: '出发', destination: '目的地', wish: '想去的地方', recommend: '顺路推荐', autoFill: 'AI 补充' }[s.source] || '站点';
  }
  function ownerNames(s, members) {
    if (!s.ownerIds || !s.ownerIds.length) return '';
    var names = s.ownerIds.map(function (id) {
      var m = (members || []).filter(function (x) { return x.id === id; })[0];
      return m ? m.name : null;
    }).filter(Boolean);
    return names.length ? '<span class="chip gray">' + esc(names.join('、')) + ' 想去</span>' : '';
  }
  /* ---------- 路线顺序链 ---------- */
  function routeChainHTML(plan) {
    var pts = [plan.origin].concat(plan.stops);
    var track = '<div class="chain-scroll"><div class="chain-track">';
    pts.forEach(function (p, i) {
      if (i > 0) {
        var leg = (plan.legs || [])[i - 1] || {};
        var rec = leg.recommended || {};
        track += '<div class="chain-link" title="第 ' + (leg.index || i) + ' 段">' +
          '<div class="cl-mode">' + esc(rec.icon || '→') + ' ' + esc(rec.name || '前往') + '</div>' +
          '<div class="cl-time">' + esc(rec.time || '') + ' · ' + esc(leg.kmText || ((leg.km || 0) + ' km')) + '</div>' +
          '<div class="cl-arrow">→</div></div>';
      }
      var day = (plan.days || []).filter(function (d) {
        return d.stops.some(function (s) { return s.name === p.name; });
      })[0];
      track += '<div class="chain-node ' + (i === 0 ? 'start' : '') + '">' +
        '<div class="cn-num">' + (i === 0 ? '起' : i) + '</div>' +
        '<div class="cn-name">' + esc(p.name) + '</div>' +
        '<div class="cn-sub">' + esc(p.city || '') + (day ? ' · Day ' + day.day : '') + '</div></div>';
    });
    var retLeg = (plan.legs || []).filter(function (l) { return l.isReturn; })[0];
    if (plan.returnToStart && retLeg) {
      var rrec = retLeg.recommended || {};
      track += '<div class="chain-link return" title="回程段">' +
        '<div class="cl-mode">↩ ' + esc(rrec.name || '返回起点') + '</div>' +
        '<div class="cl-time">' + esc(rrec.time || '') + ' · ' + esc(retLeg.kmText || (retLeg.km + ' km')) + '</div>' +
        '<div class="cl-arrow">→</div></div>' +
        '<div class="chain-node start return"><div class="cn-num">终</div>' +
        '<div class="cn-name">' + esc(plan.origin.name) + '</div>' +
        '<div class="cn-sub">回到出发地</div></div>';
    }
    track += '</div></div>';
    return '<div class="chain-box"><div class="chain-caption"><b>路线顺序</b><span>' +
      esc([plan.origin.name].concat(plan.stops.map(function (s) { return s.name; }))
        .concat(plan.returnToStart ? [plan.origin.name] : []).join(' → ')) +
      '</span></div>' + track + '</div>';
  }

  /* ---------- 分段交通 ---------- */
  function renderTransportCard(plan) {
    var legs = plan.legs || [];
    if (!legs.length) return '';
    return [
      '<div class="card">',
      '  <div class="section-title"><h3>每一段怎么走</h3><span class="sub">' + legs.length +
      ' 段 · 按推荐方式全程约 ' + fmtDur(plan.travelMinutes) + '</span></div>',
      '  <div class="hint" style="margin-bottom:14px">' + (plan.localMode
        ? '同城逐段给出步行、骑行、地铁几号线 / 几路公交、打车的时长与费用；' +
          (plan.returnToStart ? '最后一段是返回出发地。' : '最后一站结束，不返回起点。') +
          ' 线路号与时长为估算参考，出发前请以当地地图 App 实时信息为准。'
        : '每段都列出打车 / 自驾、公共交通（具体地铁线路与公交路数）、骑行或步行的时长与费用。线路、班次与时长为估算参考，出发前请以当地地图 App 实时信息为准。') + '</div>',
      '  <div class="leg-list">' + legs.map(legHTML).join('') + '</div>',
      '</div>'
    ].join('');
  }
  function legHTML(leg) {
    return '<div class="leg" id="leg-' + leg.index + '">' +
      '<div class="leg-head"><span class="leg-no">第 ' + leg.index + ' 段</span>' +
      '<b>' + esc(leg.from) + ' → ' + esc(leg.to) + '</b>' +
      '<span class="chip gray">' + esc(leg.kmText || (leg.km + ' km')) + '</span>' +
      (leg.isReturn ? '<span class="chip sun">↩ 回到起点</span>'
        : (leg.sameCity ? '<span class="chip">同城</span>' : '<span class="chip sun">跨城</span>')) + '</div>' +
      '<div class="leg-options">' + leg.options.map(function (o) {
        return '<div class="leg-opt ' + (o.recommended ? 'on' : '') + '">' +
          '<div class="lo-top"><span class="lo-icon">' + o.icon + '</span><b>' + esc(o.name) + '</b>' +
          (o.recommended ? '<span class="chip sun">推荐</span>' : '') + '</div>' +
          '<div class="lo-time">' + esc(o.time) + '</div>' +
          '<div class="lo-cost">' + esc(o.cost) + '</div>' +
          '<div class="lo-detail">' + esc(o.detail) + '</div></div>';
      }).join('') + '</div></div>';
  }

  /* ---------- 城市玩法速览 ---------- */
  function renderCityGuideCard(plan) {
    var guides = (plan.cityGuides || []).filter(function (g) { return plan.localMode || !g.isOrigin; });
    if (!guides.length) return '';
    return [
      '<div class="card">',
      '  <div class="section-title"><h3>' + (plan.localMode
        ? '第一次来' + esc(plan.city) + '？先看看有什么'
        : '第一次来这些城市？先看看有什么') + '</h3><span class="sub">' +
      guides.length + (plan.localMode ? ' 个城区板块' : ' 座途经城市') + '</span></div>',
      '  <div class="rec-intro">按城市整理的可玩地点、本地馆子与体验，纯参考，不加入行程也不计入预算。想排进行程，在上面的推荐里勾选即可。</div>',
      guides.map(function (g, gi) {
        return '<details class="city-guide" ' + (gi === 0 ? 'open' : '') + '>' +
          '<summary><span class="cg-city">' + esc(g.city) + '</span>' +
          '<span class="cg-meta">' + g.spots.length + ' 个可玩地点 · ' + g.activities.length + ' 个吃逛建议</span></summary>' +
          '<div class="cg-body">' +
          (g.spots.length ? '<div class="cg-label">还能去哪</div><div class="cg-spots">' + g.spots.map(function (sp) {
            return '<span class="cg-pill">' + esc(sp.name) + '<small>' + esc(sp.type) + ' · ' + sp.rating + '分</small></span>';
          }).join('') + '</div>' : '') +
          (g.activities.length ? '<div class="cg-label">能吃什么 / 能玩什么</div><div class="cg-acts">' +
            g.activities.map(function (a) {
              return '<div class="cg-act"><span class="cg-kind">' + esc(a.kind) + '</span>' +
                '<div style="flex:1;min-width:0"><b>' + esc(a.title) + '</b>' +
                '<div class="tiny muted">' + esc(a.note) + '</div></div>' +
                '<span class="cg-meta">' + esc(a.time) + ' · ' + (a.cost ? money(a.cost) + '/人' : '免费') + '</span></div>';
            }).join('') + '</div>' : '') +
          '</div></details>';
      }).join(''),
      '</div>'
    ].join('');
  }

  function recCardHTML(r, sel) {
    return '<div class="rec-card ' + (sel[r.id] ? 'on' : '') + '" data-action="toggle-rec" data-rec-id="' + esc(r.id) + '">' +
      '<div class="rc-top"><span class="rc-check">✓</span><div style="flex:1;min-width:0">' +
      '<h4>' + esc(r.name) + ' <span class="chip ' + (r.firstTimer ? 'sun' : 'gray') +
      '" style="font-size:10px;padding:1px 7px">' + esc(r.tag || '顺路') + '</span></h4>' +
      '<div class="rc-city">' + esc(r.city) + ' · ' + esc(r.type) + ' · 评分 ' + r.rating + '</div></div></div>' +
      '<p class="rc-desc">' + esc(r.desc) + '</p>' +
      '<p class="rc-reason">' + esc(r.reason) + '</p>' +
      '<div class="rc-metrics"><span>多绕 ' + esc(TX.fmtKm(r.detourKm)) + '</span><span>约 +' + r.extraHours + ' 小时</span>' +
      '<span>约 +' + money(r.extraCost) + '/人</span></div></div>';
  }

  function renderPlanCard(plan, target, members) {
    var c = plan.cost;
    var isLatest = state.viewingVersion == null;
    var tabs = '<div class="view-tabs">' +
      '<button class="' + (state.activeTab === 'timeline' ? 'on' : '') + '" data-action="tab" data-tab="timeline">行程时间轴</button>' +
      '<button class="' + (state.activeTab === 'map' ? 'on' : '') + '" data-action="tab" data-tab="map">地图视图</button></div>';
    var body = state.activeTab === 'timeline' ? timelineHTML(plan, members)
      : '<div id="map-canvas"></div><div class="map-legend"><span><i></i> 行程站点</span><span><i class="sun"></i> 采纳的顺路推荐</span>' +
      '<span>' + (plan.returnToStart ? '连线闭合回起点，' : '') + '为顺序连线，非真实导航路径</span></div>';
    var costRows = (plan.localMode
      ? [['市内交通', c.transport], ['门票', c.ticket], ['餐饮', c.food],
        ['打卡 / 店铺消费', c.spotSpend], ['其他', c.local], ['住宿（当日往返，不计）', 0]]
      : [['城际交通', c.transport], ['住宿', c.hotel], ['门票', c.ticket], ['餐饮', c.food],
        ['市内交通', c.local], ['打卡 / 店铺消费', c.spotSpend]]
    ).map(function (r) { return '<div><span>' + r[0] + '</span><b>' + money(r[1]) + '</b></div>'; }).join('');
    var tips = '';
    if (c.overBudget) {
      var priciest = plan.stops.slice().sort(function (a, b) { return (b.ticket || 0) - (a.ticket || 0); })[0];
      tips = '<div class="budget-note warn"><b>⚠️ 人均 ' + money(c.perPerson) + ' 已超过最低预算 ' + money(c.limit) + '</b>' +
        '<ul>' + (priciest && priciest.ticket ? '<li>去掉「' + esc(priciest.name) + '」可省约 ' + money(priciest.ticket * c.people) + '（门票）</li>' : '') +
        (plan.acceptedSpots && plan.acceptedSpots.length ? '<li>取消 1 个已采纳的顺路推荐，可少一笔门票与绕行成本</li>' : '') +
        '<li>' + (c.noHotel ? '减少一个收费景点或一顿正餐，能最直接压低人均花费' : '把天数减 1 天，可省一晚住宿与一天餐饮') + '</li></ul></div>';
    } else {
      tips = '<div class="budget-note">✅ 人均 ' + money(c.perPerson) + '，在最低预算 ' + money(c.limit) +
        ' 之内，还剩约 ' + money(c.limit - c.perPerson) + '。' +
        (c.memberBudgets.length > 1 ? ' 各成员预算：' + c.memberBudgets.map(function (b) { return esc(b.name) + ' ' + money(b.budget); }).join(' / ') : '') +
        '</div>';
    }
    return [
      '<div class="card">',
      '  <div class="plan-top"><div><h2>旅行路线方案 <span class="chip">V' + plan.version + '</span>' +
      ' <span class="chip ' + (plan.localMode ? 'sun' : 'gray') + '">' + esc(plan.tripType || '跨城旅行') + '</span></h2>',
      '    <div class="p-meta">' + esc(plan.reason) + ' · 由 ' + esc(plan.createdBy) + ' 生成 · ' + ts(plan.createdAt) +
      ' · 基于 ' + plan.memberNames.length + ' 位成员（' + esc(plan.memberNames.join('、')) + '） · ' +
      (plan.localMode
        ? esc(plan.city) + '市内' + (plan.returnToStart ? ' · 最后回到' + esc(plan.origin.name) : ' · 最后一站结束')
        : '单向串联，终点不回头') + '</div></div>',
      '    <div class="row wrap"><button class="btn btn-ghost btn-sm" data-action="copy-plan">复制行程</button>' +
      '      <button class="btn btn-ghost btn-sm" data-action="export-plan">导出文本</button></div>',
      '  </div>',
      !isLatest ? '<div class="update-banner" style="margin-bottom:16px">正在查看历史版本 V' + plan.version + '，不是最新版本。' +
        '<button class="btn btn-soft btn-sm" data-action="back-latest">回到最新版本 →</button></div>' : '',
      '  <div class="stats">',
      '    <div class="stat"><div class="s-label">行程天数</div><div class="s-value">' + plan.days.length + '<small>天</small></div></div>',
      '    <div class="stat"><div class="s-label">途经站点</div><div class="s-value">' + plan.stops.length + '<small>个</small></div></div>',
      '    <div class="stat"><div class="s-label">估算里程</div><div class="s-value">' + c.km + '<small>km</small></div></div>',
      '    <div class="stat ' + (c.overBudget ? 'warn' : '') + '"><div class="s-label">人均花费 / 最低预算</div>' +
      '      <div class="s-value">' + money(c.perPerson) + '<small> / ' + money(c.limit) + '</small></div></div>',
      '  </div>',
      plan.dayReason ? '<div class="day-reason">ℹ️ ' + esc(plan.dayReason) + '</div>' : '',
      dayFitHTML(plan, target),
      routeChainHTML(plan),
      tabs, body,
      '  <div class="divider"></div>',
      '  <div class="section-title"><h3>费用明细</h3><span class="sub">' + c.people + ' 人 · ' + esc(c.mode) + ' · 合计 ' + money(c.total) + '</span></div>',
      '  <div class="cost-grid">' + costRows + '</div>', tips,
      '</div>'
    ].join('');
  }
  // 计划天数被顺路推荐撑大时，给出「怎么压回计划天数」的具体建议
  function dayFitHTML(plan, target) {
    var f = plan.dayFit;
    if (!f) return '';
    var isSolo = target === 'solo';
    var lines = [];
    lines.push('<div class="df-line">当前排成 <b>' + f.days + ' 天</b>，比你计划的 <b>' + f.targetDays + ' 天</b> 多 ' + f.over +
      ' 天：加入顺路推荐后总停留约 ' + f.totalStay + ' 小时，按现在的「' + esc(f.pace) + '」节奏、每天约 9 小时算，' +
      f.targetDays + ' 天放不下。</div>');
    if (f.pace !== '紧凑') {
      if (f.compactOk) {
        lines.push('<div class="df-opt"><b>① 改成「紧凑」节奏</b>：' + f.targetDays + ' 天可以排下全部 ' + plan.stops.length +
          ' 个点，平均每天约 ' + f.avgIfTarget + ' 小时。' +
          (isSolo ? ' <button class="btn btn-soft btn-sm" data-action="fit-compact">改为紧凑并重排</button>' : '') + '</div>');
      } else if (f.compactAfterRemoveOk) {
        lines.push('<div class="df-opt"><b>① 改成「紧凑」节奏</b>：单改节奏仍需 ' + f.compactDays +
          ' 天（单日点太多或停留太长），建议配合下面删掉几个顺路点。</div>');
      } else {
        lines.push('<div class="df-opt"><b>① 改成「紧凑」节奏</b>：仍要 ' + f.compactDays +
          ' 天，只靠节奏压不回 ' + f.targetDays + ' 天。</div>');
      }
    }
    if (f.removeList.length) {
      var recH = Math.round(f.removeList.reduce(function (a, x) { return a + x.stay; }, 0) * 10) / 10;
      var recChips = f.removeList.map(function (x) {
        return '<span class="df-chip">' + esc(x.name) + ' · ' + x.stay + 'h</span>';
      }).join('');
      lines.push('<div class="df-opt"><b>② 去掉这几个顺路加入的点</b>（' + f.removeList.length + ' 个，共省约 ' + recH + ' 小时）：' +
        recChips + ' → ' + (f.daysAfterRemove <= f.targetDays
          ? '可回到 ' + f.targetDays + ' 天。'
          : '仍要 ' + f.daysAfterRemove + ' 天，还需看第③条。') +
        (isSolo && f.daysAfterRemove <= f.targetDays
          ? ' <button class="btn btn-sun btn-sm" data-action="fit-trim" data-mode="rec">去掉并重排</button>' : '') + '</div>');
    }
    if (f.wishRemoveList.length) {
      var wishH = Math.round(f.wishRemoveList.reduce(function (a, x) { return a + x.stay; }, 0) * 10) / 10;
      var wishChips = f.wishRemoveList.map(function (x) {
        return '<span class="df-chip">' + esc(x.name) + ' · ' + x.stay + 'h</span>';
      }).join('');
      lines.push('<div class="df-opt"><b>③ 你填的清单里也得再少去几个</b>（停留最长的先，共省约 ' + wishH + ' 小时）：' + wishChips +
        (f.daysAfterWishRemove <= f.targetDays
          ? ' → 连同第②条一起去掉后，可回到 ' + f.targetDays + ' 天。'
          : ' → 去掉后仍需 ' + f.daysAfterWishRemove + ' 天，建议同时改紧凑。') +
        (isSolo && f.daysAfterWishRemove <= f.targetDays
          ? ' <button class="btn btn-sun btn-sm" data-action="fit-trim" data-mode="all">按建议去掉并重排</button>' : '') + '</div>');
    }
    return '<div class="day-fit"><div class="df-title">⏱ 想把行程严格控制在 ' + f.targetDays + ' 天？</div>' + lines.join('') +
      '<div class="df-foot">' + (isSolo
        ? '按建议重排会生成新版本，旧方案仍保留可回看；也可以在下面时间轴里自行取舍。'
        : '多人房间可把偏好里的节奏改为「紧凑」后重新生成，或由成员去掉不必要的点。') + '</div></div>';
  }
  function timelineHTML(plan, members) {
    var origin = plan.origin;
    var emptyDay = (plan.recommendations && plan.recommendations.length && !plan.dismissed)
      ? '机动日 · 这一天还空着，可以从下面的顺路推荐里挑一个加进来'
      : '机动日 · 自由活动或补给休息';
    var originDesc = plan.localMode
      ? '本次游玩的起点' + (plan.returnToStart ? '，走完一圈会回到这里' : '，行程在最后一站结束') +
        '；由 AI 按停留时长与地理位置排出先后顺序'
      : '第一站从这里开始，按地理顺序串联所有人的目的地';
    var head = '<div class="stop-list" style="margin-bottom:16px"><div class="stop-item origin">' +
      '<div class="stop-num">起</div><div class="stop-body"><div class="st-name">从 ' + esc(origin.name) + ' 出发' +
      ' <span class="chip gray">' + (plan.localMode ? '游玩起点' : '集合点') + '</span></div><div class="st-desc">' +
      (plan.otherOrigins && plan.otherOrigins.length
        ? '其他成员起点：' + esc(plan.otherOrigins.join('、')) + '（可自行前往汇合）；' + originDesc
        : originDesc) +
      '</div></div></div></div>';
    return '<div class="timeline">' + head + plan.days.map(function (day) {
      var hours = day.stops.reduce(function (a, s) { return a + (s.stay || 2); }, 0);
      return '<div class="day-block"><div class="day-head"><span class="day-badge">Day ' + day.day + '</span>' +
        (day.theme ? '<span class="chip sun">' + esc(day.theme) + '</span>' : '') +
        '<span class="d-note">' + day.stops.length + ' 个站点 · 约 ' + Math.round(hours) + ' 小时游玩' +
        (day.startAt ? ' · ' + esc(day.startAt) + ' 出发' : '') +
        (day.returnAt ? ' · ' + esc(day.returnAt) + ' 回到起点' : '') + '</span></div>' +
        (day.note ? '<div class="day-ai-note">🤖 ' + esc(day.note) + '</div>' : '') +
        '<div class="stop-list">' + (day.stops.length ? day.stops.map(function (s, i) {
          return '<div class="stop-item ' + (s.source === 'recommend' ? 'rec' : '') + '">' +
            '<div class="stop-num">' + (i + 1) + '</div>' +
            '<div class="stop-body"><div class="st-name">' + esc(s.name) +
            (s.arrive ? ' <span class="chip time">' + esc(s.arrive) + '–' + esc(s.leave) + '</span>' : '') +
            ' <span class="chip ' + (s.source === 'recommend' ? 'sun' : 'gray') + '">' + sourceLabel(s) + '</span></div>' +
            '<div class="st-desc">' + esc(s.desc || '') + (s.custom ? ' · 自定义地点，位置为估算' : '') + '</div>' +
            '<div class="st-tags"><span class="chip gray">' + esc(s.city) + '</span><span class="chip gray">' + esc(s.type) + '</span>' +
            (s.mealHint ? '<span class="chip sun">' + esc(s.mealHint) + '</span>' : '') +
            ownerNames(s, members) + '</div>' +
            (function () {
              var amapActs = s.amapNearby || [];
              var builtinActs = s.activities || [];
              if (!amapActs.length && !builtinActs.length) return '';
              var total = amapActs.length + builtinActs.length;
              function actRow(a) {
                var live = a.source === 'amap';
                // 高德收录的店铺没有「游玩时长/人均」这类内置估算，展示评分更实在
                var meta = live
                  ? (a.rating ? '★' + Number(a.rating).toFixed(1) + ' · 高德' : '高德实收录')
                  : esc(a.time) + ' · ' + (a.cost ? money(a.cost) + '/人' : '免费');
                return '<div class="act-item' + (live ? ' live' : '') + '"><span class="act-kind">' + esc(a.kind) + '</span>' +
                  '<div style="flex:1;min-width:0"><b>' + esc(a.title) + '</b>' +
                  (a.distanceKm != null ? '<span class="act-dist">' + (a.distanceKm < 1 ? Math.round(a.distanceKm * 1000) + ' m' : a.distanceKm + ' km') + '</span>' : '') +
                  '<div class="tiny muted">' + esc(a.note) + '</div></div>' +
                  '<span class="act-meta">' + meta + '</span></div>';
              }
              return '<details class="stop-act"><summary>🍜 这站附近能吃什么、逛什么（' + total + '）</summary>' +
                '<div class="act-list">' + amapActs.map(actRow).join('') + builtinActs.map(actRow).join('') + '</div>' +
                '<div class="act-hint">按该站点坐标附近的店铺推荐，不同站点给出不同内容；距离与人均是估算，出发前请以地图 App 实时信息为准。</div>' +
                '</details>';
            })() +
            '</div>' +
            '<div class="stop-side"><b>停留 ' + (s.stay || 2) + 'h</b>' +
            (s.ticket ? '门票 ' + money(s.ticket) : '免费') +
            (s.spend ? ' · 人均约 ' + money(s.spend) : '') + '</div></div>';
        }).join('') : '<div class="day-empty">' + emptyDay + '</div>') + '</div></div>';
    }).join('') + '</div>';
  }

  /* ---------- 推荐 ---------- */
  var REC_FILTERS = [
    ['all', '全部'], ['onRoute', '顺路'], ['cityPick', '初访必去'],
    ['美食', '美食'], ['自然', '自然'], ['人文', '人文'], ['夜景', '夜景'],
    ['小众', '小众'], ['拍照', '拍照'], ['亲子', '亲子'], ['休闲', '休闲']
  ];
  function renderRecCard(plan, target) {
    var k = selKey(target, plan), sel = getSel(k);
    var recs = plan.recommendations || [];
    var count = recs.filter(function (r) { return sel[r.id]; }).length;
    var filter = state.recFilter || 'all';
    var shown = recs.filter(function (r) {
      return filter === 'all' || r.group === filter || r.type === filter;
    });
    var inner;
    if (plan.dismissed) {
      inner = '<div class="rec-dismissed">已选择「坚持原路线」，这些推荐没有加入行程。' +
        '<div style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-action="reconsider">重新考虑推荐</button></div></div>';
    } else if (!recs.length) {
      inner = '<div class="rec-dismissed">这条路线附近暂时没有合适的推荐，按你填的清单走就很好。</div>';
    } else {
      var groups = [
        { key: 'onRoute', title: '🛣️ 顺路就能拐过去', sub: '几乎不多走路，适合临时补一个点' },
        { key: 'cityPick', title: '🏙️ 第一次来，这些也别漏', sub: '途经城市的高分玩法，帮你把这座城玩全' }
      ];
      var parts = groups.map(function (g) {
        var list = shown.filter(function (r) { return (r.group || 'onRoute') === g.key; });
        if (!list.length) return '';
        return '<div class="rec-group"><div class="rec-group-head"><b>' + g.title + '</b>' +
          '<span>' + g.sub + ' · ' + list.length + ' 个</span></div>' +
          '<div class="rec-grid">' + list.map(function (r) { return recCardHTML(r, sel); }).join('') +
          '</div></div>';
      }).join('');
      inner = '<div class="rec-filter">' + REC_FILTERS.map(function (f) {
        return '<button class="interest-pill ' + (filter === f[0] ? 'on' : '') +
          '" data-action="rec-filter" data-value="' + esc(f[0]) + '">' + esc(f[1]) + '</button>';
      }).join('') + '</div>' +
        (parts || '<div class="rec-dismissed">这个筛选下暂时没有推荐，换一个标签看看。</div>') +
        '<div class="rec-actions"><span class="sel-count">已选 ' + count + ' 个 · 当前显示 ' + shown.length + ' 个</span>' +
        '<button class="btn btn-sun btn-sm" data-action="accept-selected"' + (count ? '' : ' disabled') + '>加入所选，生成新方案</button>' +
        '<button class="btn btn-ghost btn-sm" data-action="keep-original">坚持原路线</button></div>';
    }
    return '<div class="card"><div class="section-title"><h3>✨ 没填进清单、但值得去的地方</h3>' +
      '<span class="sub">V' + plan.version + ' · 共 ' + recs.length + ' 个候选</span></div>' +
      '<div class="rec-intro">分两类：一类是<b>顺路</b>、几乎不绕路的；一类是<b>初访必去</b>，专门给第一次来、还不知道这座城市有什么的人。' +
      '每张卡片都写清多绕多远、多花多久、多花多少钱；勾选加入后会重排路线并生成新版本，也可以坚持原路线。</div>' +
      inner + '</div>';
  }

  /* ---------- 版本与差异 ---------- */
  function renderVersionCard(plans, target) {
    return '<div class="card"><div class="section-title"><h3>方案版本</h3><span class="sub">共 ' + plans.length + ' 版 · 历史不覆盖</span></div>' +
      '<div class="version-list">' + plans.slice().reverse().map(function (p) {
        var on = (state.viewingVersion == null && p === plans[plans.length - 1]) || state.viewingVersion === p.version;
        return '<button class="version-item ' + (on ? 'on' : '') + '" data-action="view-version" data-version="' + p.version + '">' +
          '<span class="v-badge">V' + p.version + '</span><span class="v-main"><span class="v-reason">' + esc(p.reason) +
          ' · ' + p.stops.length + ' 站 · ' + money(p.cost.perPerson) + '/人</span>' +
          '<span class="v-time">' + esc(p.createdBy) + ' · ' + ts(p.createdAt) + '</span></span><span class="v-arrow">›</span></button>';
      }).join('') + '</div>' +
      '<div class="hint">点任意版本可回看。新成员提交偏好后，点「更新方案」就会基于全员最新数据生成下一版。</div></div>';
  }
  function renderDiffCard(plan) {
    var d = plan.diff || { initial: true };
    var rows = [];
    function row(tag, label, text) { rows.push('<div class="diff-row"><span class="d-tag ' + tag + '">' + label + '</span><span>' + text + '</span></div>'); }
    if (d.initial) {
      row('info', '始', '首个方案：' + esc(d.summary || '') + '，共 ' + plan.stops.length + ' 个站点、' + plan.days.length + ' 天。');
    } else {
      if (d.newMembers && d.newMembers.length) row('plus', '+', '新增成员：' + esc(d.newMembers.join('、')) + '，其目的地与愿望地点已并入路线');
      if (d.addedStops && d.addedStops.length) row('plus', '+', '新增站点：' + esc(d.addedStops.join('、')));
      if (d.removedStops && d.removedStops.length) row('minus', '−', '移除站点：' + esc(d.removedStops.join('、')));
      if (d.reordered) row('swap', '⇄', '有 ' + d.reordered + ' 个站点的先后顺序被重新排过');
      if (d.acceptedDelta > 0) row('plus', '+', '采纳了 ' + d.acceptedDelta + ' 个顺路推荐');
      var cd = d.costDelta || 0, kd = d.kmDelta || 0, dd = d.dayDelta || 0;
      row('info', '¥', '人均花费 ' + (cd === 0 ? '持平' : (cd > 0 ? '+' : '−') + money(Math.abs(cd))) +
        '，里程 ' + (kd === 0 ? '持平' : (kd > 0 ? '+' : '−') + TX.fmtKm(Math.abs(kd))) +
        '，天数 ' + (dd === 0 ? '不变' : (dd > 0 ? '+' : '−') + Math.abs(dd) + ' 天'));
      if (!rows.length) row('info', '·', '与上一版相比没有实质变化');
    }
    return '<div class="card"><div class="section-title"><h3>这一版改了什么</h3><span class="sub">V' + plan.version +
      (d.initial ? ' 首版' : ' 对比 V' + (plan.version - 1)) + '</span></div>' +
      '<div class="diff-box">' + (rows.length ? rows.join('') : '<div class="diff-empty">暂无差异</div>') + '</div></div>';
  }

  /* ---------- 地图（腾讯地图 GL JS，密钥代理模式，前端无密钥） ---------- */
  function afterRender(plan) {
    state.map = null;
    if (plan && state.activeTab === 'map') initMap(plan);
  }
  function initMap(plan) {
    var el = document.getElementById('map-canvas');
    if (!el) return;
    if (window.TMap) { drawMap(plan, el); return; }
    if (state.mapFailed) { mapFallback(el); return; }
    var host = (window._TMapSecurityConfig && window._TMapSecurityConfig.serviceHost) || '';
    var badge = '<div class="map-fallback"><div style="font-size:30px">🗺️</div><p>地图正在加载…</p></div>';
    el.innerHTML = badge;
    if (state.mapLoading) return;
    state.mapLoading = true;
    var done = false;
    function finish(ok) {
      if (done) return; done = true; state.mapLoading = false;
      var box = document.getElementById('map-canvas');
      if (!box) return;
      if (ok && window.TMap) drawMap(plan, box);
      else { state.mapFailed = true; mapFallback(box); }
    }
    var s = document.createElement('script');
    s.src = 'https://map.qq.com/api/gljs?v=1.exp';
    s.onload = function () { finish(!!window.TMap); };
    s.onerror = function () { finish(false); };
    document.head.appendChild(s);
    setTimeout(function () { finish(!!window.TMap); }, 7000);
    if (host.indexOf('__WB_') >= 0) {
      // 占位符未被运行时替换时仍尝试加载；失败会自动降级为时间轴
    }
  }
  function mapFallback(el) {
    el.innerHTML = '<div class="map-fallback"><div style="font-size:30px">🧭</div>' +
      '<p><b>地图暂时不可用</b></p><p class="tiny">可能是当前环境未接入地图服务或网络受限。<br>行程顺序与全部信息在「行程时间轴」里一样完整。</p>' +
      '<button class="btn btn-soft btn-sm" data-action="tab" data-tab="timeline">切回行程时间轴</button></div>';
  }
  function pin(color, text) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36">' +
      '<path d="M14 35s12-13.2 12-21A12 12 0 1 0 2 14c0 7.8 12 21 12 21z" fill="' + color + '" stroke="#fff" stroke-width="2"/>' +
      '<circle cx="14" cy="14" r="5" fill="#fff"/>' +
      (text ? '<text x="14" y="17.5" text-anchor="middle" font-size="8" font-weight="bold" fill="' + color + '">' + text + '</text>' : '') +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function drawMap(plan, el) {
    try {
      var T = window.TMap;
      var pts = [plan.origin].concat(plan.stops);
      var lats = pts.map(function (p) { return p.lat; }), lngs = pts.map(function (p) { return p.lng; });
      var minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
      var minLng = Math.min.apply(null, lngs), maxLng = Math.max.apply(null, lngs);
      var span = Math.max(maxLat - minLat, (maxLng - minLng) * 0.75);
      var zoom = plan.localMode
        ? (span > 0.6 ? 11 : span > 0.3 ? 12 : span > 0.12 ? 13 : 14)
        : (span > 18 ? 4 : span > 9 ? 5 : span > 4 ? 6 : span > 2 ? 7 : span > 1 ? 8 : span > 0.5 ? 9 : span > 0.2 ? 10 : 11);
      var map = new T.Map(el, { center: new T.LatLng((minLat + maxLat) / 2, (minLng + maxLng) / 2), zoom: zoom });
      state.map = map;
      // 回程闭环：把起点再接回路径末端
      var pathPts = plan.returnToStart ? pts.concat([plan.origin]) : pts;
      var path = pathPts.map(function (p) { return new T.LatLng(p.lat, p.lng); });
      new T.MultiPolyline({
        map: map,
        styles: { route: new T.PolylineStyle({ color: '#0F766E', width: 5, borderWidth: 1, borderColor: '#ffffff' }) },
        geometries: [{ id: 'route', styleId: 'route', paths: path }]
      });
      new T.MultiMarker({
        map: map,
        styles: {
          origin: new T.MarkerStyle({ width: 28, height: 36, anchor: { x: 14, y: 36 }, src: pin('#1b2b2a', '') }),
          normal: new T.MarkerStyle({ width: 28, height: 36, anchor: { x: 14, y: 36 }, src: pin('#0f766e', '') }),
          rec: new T.MarkerStyle({ width: 28, height: 36, anchor: { x: 14, y: 36 }, src: pin('#f0a500', '') })
        },
        geometries: pts.map(function (p, i) {
          return { id: 'mk' + i, styleId: i === 0 ? 'origin' : (p.source === 'recommend' ? 'rec' : 'normal'), position: new T.LatLng(p.lat, p.lng) };
        })
      });
      try {
        new T.MultiLabel({
          map: map,
          styles: { lb: new T.LabelStyle({ color: '#1b2b2a', size: 12, offset: { x: 0, y: -16 } }) },
          geometries: pts.map(function (p, i) {
            return { id: 'lb' + i, styleId: 'lb', position: new T.LatLng(p.lat, p.lng), content: p.name };
          })
        });
      } catch (e) { /* 标签不可用时忽略，不影响标记与连线 */ }
    } catch (e) {
      state.mapFailed = true;
      mapFallback(el);
    }
  }

  /* ---------- 行程文本 ---------- */
  function planText(plan) {
    var lines = ['【同行 · 旅行路线 V' + plan.version + '】',
      '模式：' + (plan.tripType || '跨城旅行') + (plan.localMode ? '（' + plan.city + '市内）' : ''),
      '出发地：' + plan.origin.name + (plan.localMode ? '（本次游玩起点）' : ''),
      '成员：' + plan.memberNames.join('、'),
      '天数：' + plan.days.length + ' 天 · 站点：' + plan.stops.length + ' 个',
      '人均花费：' + money(plan.cost.perPerson) + '（最低预算 ' + money(plan.cost.limit) + '）' +
      (plan.cost.noHotel ? ' · 当日往返不含住宿' : ''),
      '路线顺序：' + [plan.origin.name].concat(plan.stops.map(function (s) { return s.name; }))
        .concat(plan.returnToStart ? [plan.origin.name] : []).join(' → '), ''];
    if (plan.dayReason) { lines.push('※ ' + plan.dayReason); lines.push(''); }
    lines.push('【分段交通】');
    (plan.legs || []).forEach(function (l) {
      lines.push('第 ' + l.index + ' 段：' + l.from + ' → ' + l.to + '（' +
        (l.kmText || l.km + ' km') + (l.isReturn ? '，回程' : '') + '，推荐 ' +
        l.recommended.name + ' ' + l.recommended.time + '）');
      l.options.forEach(function (o) {
        lines.push('   · ' + o.name + '：' + o.time + '，' + o.cost + '。' + o.detail);
      });
    });
    lines.push('');
    plan.days.forEach(function (d) {
      lines.push('Day ' + d.day + (d.startAt
        ? '（' + d.startAt + ' 出发' + (d.returnAt ? '，' + d.returnAt + ' 回到起点' : '') + '）' : ''));
      if (!d.stops.length) lines.push('  机动日 / 自由活动');
      d.stops.forEach(function (s, i) {
        lines.push('  ' + (i + 1) + '. ' + s.name + '（' +
          (s.arrive ? s.arrive + '–' + s.leave + ' · ' : '') + s.city + ' · 停留 ' + s.stay + 'h' +
          (s.ticket ? ' · 门票 ' + money(s.ticket) : ' · 免费') +
          (s.spend ? ' · 人均约 ' + money(s.spend) : '') + '）' +
          (s.mealHint ? '  ← ' + s.mealHint : ''));
        var nearby = (s.amapNearby || []).concat(s.activities || []);
        if (nearby.length) {
          lines.push('       这站附近：');
          nearby.forEach(function (a) {
            lines.push('         · ' + a.title + '（' + a.kind +
              (a.distanceKm != null ? ' · 约 ' + (a.distanceKm < 1 ? Math.round(a.distanceKm * 1000) + ' m' : a.distanceKm + ' km') : '') +
              ' · ' + a.time + ' · ' + (a.cost ? money(a.cost) + '/人' : '免费') + '）' + (a.note ? ' ' + a.note : ''));
          });
        }
      });
      lines.push('');
    });
    var picks = (plan.recommendations || []).filter(function (r) { return r.group === 'cityPick'; });
    if (picks.length) {
      lines.push('【第一次来可以补充的地方】');
      lines.push('  ' + picks.map(function (r) { return r.city + '·' + r.name; }).join('、'));
      lines.push('');
    }
    if (plan.aiInsight) {
      var ai = plan.aiInsight;
      lines.push('【AI 行程解读 · ' + (ai.model || 'AI') + '】');
      if (ai.overview) lines.push('  ' + ai.overview);
      (ai.dayRhythm || []).forEach(function (d) {
        lines.push('  ' + (d.day || '') + '：' + (d.text || ''));
      });
      (ai.stopTips || []).forEach(function (t) {
        lines.push('  · ' + (t.name || '') + '（' + (t.time || '建议时段') + '）：' + (t.tip || ''));
      });
      if (ai.recommendationAdvice) lines.push('  推荐取舍：' + ai.recommendationAdvice);
      if (ai.budgetAdvice) lines.push('  预算建议：' + ai.budgetAdvice);
      if (ai.groupAdvice) lines.push('  同行协调：' + ai.groupAdvice);
      lines.push('');
    }
    lines.push('※ 线路、班次、时长与费用均为估算参考；同城地点使用内置公开地标参考坐标（GCJ-02），不是导航实测值。出行前请以当地地图 App 实时信息为准。');
    return lines.join('\n');
  }

  /* ---------- 动作 ---------- */
  function currentPlan() {
    if (state.view === 'solo') {
      var ps = TX.store().solo.plans;
      return { plan: pickVersion(ps, 'solo'), target: 'solo' };
    }
    var room = TX.getRoom(state.roomCode);
    if (!room) return { plan: null, target: 'room' };
    return { plan: pickVersion(room.plans, room.code), target: room.code };
  }
  function isKeyError(code) {
    return /NO_KEY|HTTP_401|HTTP_403|BAD_URL/.test(String(code || ''));
  }

  // 核心生成流程：收集表单 → 生成规划简报 → 调 AI 决策（失败自动带反馈重试 1 次）→ 校验并核算 → 写入新版本
  // 没有可用 AI 时不生成路线、不调用任何本地排法替代；已填写的表单与历史版本原样保留
  async function runPlanFlow(target, opts) {
    opts = opts || {};
    if (state.generating) { toast('AI 正在规划上一条路线，请稍候'); return { ok: false, busy: true }; }
    var form, room = null, roomLike, reason = opts.reason || '';
    if (target === 'solo') {
      form = TX.normalizeForm(soloDraft().form);
      if (!form.origin || !form.destination) {
        toast(form.tripType === '同城打卡' ? '请先填写游玩起点和要玩的城市' : '请先填写出发地和目的地', true); return { ok: false };
      }
      if (form.tripType === '同城打卡' && !form.wishes.length) { toast('同城打卡请至少填一个想去的地方', true); return { ok: false }; }
      roomLike = {
        members: [{ id: 'solo', name: form.name || '我', submittedAt: 1, form: form }],
        plans: TX.store().solo.plans, currentVersion: TX.store().solo.plans.length
      };
      if (!reason) reason = TX.store().solo.plans.length ? 'AI 重新规划路线' : 'AI 规划生成路线';
    } else {
      room = TX.getRoom(state.roomCode);
      if (!room) { toast('房间不存在', true); return { ok: false }; }
      var rd = roomDraft(room);
      form = TX.normalizeForm(rd.form);
      if (!form.origin || !form.destination) {
        toast(form.tripType === '同城打卡' ? '请先填写你的游玩起点和要玩的城市' : '请先填写你自己的出发地和目的地', true); return { ok: false };
      }
      if (form.tripType === '同城打卡' && !form.wishes.length) { toast('同城打卡请至少填一个想去的地方', true); return { ok: false }; }
      var hasPlans = room.plans.length > 0;
      var hadUpdate = hasPlans ? TX.needsUpdate(room) : false;
      var sub = TX.submitForm(room.code, form);
      if (!sub.ok) { toast(sub.error, true); return { ok: false }; }
      room = TX.getRoom(room.code);
      roomLike = room;
      if (!reason) reason = !hasPlans ? 'AI 首次生成方案' : (hadUpdate ? '成员更新 · AI 方案迭代' : 'AI 重新规划方案');
    }
    var prep = TX.preparePlanBrief(roomLike, {
      mode: target === 'solo' ? 'solo' : 'room',
      acceptedIds: opts.acceptedIds || [], removeNames: opts.removeNames || []
    });
    if (!prep.ok) { toast(prep.error, true); return { ok: false }; }
    var bridge = window.txDesktop;
    if (!bridge || !bridge.aiPlan) {
      state.genError = { code: 'NO_BRIDGE', message: '当前环境不支持 AI 规划，请使用桌面版或更新到最新版本' };
      render(); toast(state.genError.message, true); return { ok: false };
    }
    state.generating = true; state.generatingLabel = ''; state.genError = null; state.aiNotice = '';
    render();
    var lastErr = '', lastCode = '', result = null;
    try {
      for (var attempt = 0; attempt < 2 && !result; attempt++) {
        var brief = prep.brief;
        if (attempt > 0) {
          brief = Object.assign({}, prep.brief, {
            retryHint: '上一次输出未通过校验：' + lastErr + '。请重新输出完整 JSON：所有 required 地点恰好出现一次，只使用 candidates 里的 name，天数优先等于 targetDays（确认排不下才增加），每天停留时长不超过 dayCapHours。'
          });
        }
        var resp;
        try { resp = await bridge.aiPlan(brief); }
        catch (e) { resp = { ok: false, code: 'APP_ERROR', message: String((e && e.message) || e) }; }
        if (!resp || !resp.ok) {
          lastErr = (resp && resp.message) || 'AI 规划失败';
          lastCode = (resp && resp.code) || 'AI_ERROR';
          if (isKeyError(lastCode) || lastCode === 'NETWORK' || lastCode === 'HTTP_429') break;
          continue;
        }
        var res = target === 'solo'
          ? TX.generateSoloPlan(form, Object.assign({}, opts, { aiDecision: resp.decision, reason: reason }))
          : TX.generateRoomPlan(room.code, Object.assign({}, opts, { aiDecision: resp.decision, reason: reason }));
        if (res && res.ok) { result = res; break; }
        lastErr = (res && res.error) || 'AI 返回的行程未通过校验';
        lastCode = (res && res.code) || 'AI_INVALID';
      }
    } catch (e) {
      lastErr = String((e && e.message) || e); lastCode = 'APP_ERROR';
    }
    state.generating = false;
    if (result) {
      state.genError = null; state.viewingVersion = null; state.selected = {};
      state.activeTab = 'timeline'; state.recFilter = 'all';
      render();
      toast(opts.successText ? opts.successText(result.plan) : ('V' + result.plan.version + ' 已由 AI 规划完成，路线、交通与推荐都准备好了'));
      enrichNearbyWithAmap(result.plan, state.view);
      return result;
    }
    state.genError = { code: lastCode, message: lastErr || 'AI 规划失败，请重试' };
    render();
    toast('AI 规划失败：' + state.genError.message, true);
    if (isKeyError(lastCode)) openAIHelp();
    return { ok: false, code: lastCode, error: state.genError.message };
  }

  function doGenerate() {
    return runPlanFlow(state.view === 'solo' ? 'solo' : 'room', {});
  }

  /* ---------- 高德数据源设置 ---------- */
  async function openAmapSettings() {
    if (!window.txDesktop || !window.txDesktop.getAmapSettings) {
      toast('请在桌面版中配置高德 Key', true); return;
    }
    var s;
    try { s = await window.txDesktop.getAmapSettings(); }
    catch (e) { toast('读取高德设置失败', true); return; }
    state.amap.keySet = !!s.keySet;
    state.amap.key = s.key || '';
    state.amap.builtin = !!s.builtin;
    showModal('<h3>高德地图数据（可选）</h3>' +
      '<p class="m-sub">填入高德开放平台的「Web 服务 Key」后，每个站点会自动补充附近 1–2 公里的真实店铺、饭馆和小店。' + (IS_WEB ? 'Key 保存在本机浏览器，不会上传到服务器。' : 'Key 由主进程加密保存在本机，不会发给任何同伴。') + '</p>' +
      (s.builtin ? '<div class="hint">当前正在使用应用内置的高德 Key，装完即开箱可用。想换成本人自己的 Key，填在下面保存即可覆盖；留空保存则继续用内置 Key。</div>' : '') +
      '<div class="form-row"><label class="field-label">高德 Web 服务 Key</label>' +
      '<input class="input" id="amap-key" type="password" value="' + esc(s.key || '') + '" placeholder="在此粘贴 Key" autocomplete="off"></div>' +
      '<div class="amap-help">' +
      '<b>怎么申请（免费，约 5 分钟）</b>' +
      '<div>1. 打开 lbs.amap.com，右上角注册/登录，进「控制台」。</div>' +
      '<div>2. 左侧「账号中心 → 账号认证 → 个人开发者认证」，用支付宝刷脸完成实名。</div>' +
      '<div>3. 左侧「应用管理 → 我的应用 → 创建新应用」（名称随意，类型选「出行」或「其他」）。</div>' +
      '<div>4. 在该应用右侧点「添加 Key」，<b>服务平台必须选「Web 服务」</b>（选成「Web 端(JS API)」会报 INVALID_USER_KEY）。</div>' +
      '<div>5. 复制生成的 32 位 Key 粘到上面，点「测试连接」再「保存设置」。</div>' +
      '</div>' +
      '<div class="hint">额度提醒：个人认证开发者的「周边/关键字搜索」约 100 次/日，一个 10 站方案约消耗 10 次，正常试用够用；用完当天会提示限流，第二天重置。地理编码、路径规划类额度高得多（约 5000 次/日）。想要更高搜索额度需企业认证或购买流量包。</div>' +
      '<div class="hint">高德 Key 是可选的：不填也能用应用内置的 110 个带坐标真实店铺给每个站点推荐不同的附近玩法；填了会更全更实时。它和上方「AI 设置」里的 AI 密钥是两回事，AI 密钥是生成路线的必需项。</div>' +
      '<div class="m-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal">取消</button>' +
      '<button class="btn btn-ghost" data-action="amap-test">测试连接</button>' +
      '<button class="btn btn-primary" data-action="amap-save">保存设置</button></div>');
  }
  async function saveAmapSettings() {
    var el = document.getElementById('amap-key');
    if (!el) return;
    var key = el.value.trim();
    try {
      var s = await window.txDesktop.setAmapSettings({ key: key });
      closeModal();
      state.amap.keySet = !!s.keySet;
      state.amap.key = s.key || '';
      state.amap.status = 'idle';
      toast(key ? '高德 Key 已保存' : '已清空高德 Key，将使用内置数据');
    } catch (e) { toast('保存失败：' + String(e && e.message || e), true); }
  }
  async function testAmapSettings() {
    var el = document.getElementById('amap-key');
    var key = el ? el.value.trim() : '';
    if (key) {
      try { await window.txDesktop.setAmapSettings({ key: key }); }
      catch (e) { toast('保存 Key 失败', true); return; }
    }
    if (!window.txDesktop.amapTest) { toast('当前版本不支持高德测试', true); return; }
    toast('正在测试高德连接…');
    var r = await window.txDesktop.amapTest();
    if (r && r.ok) toast('高德连接成功，样例：' + (r.sample || '已联通'));
    else toast('高德连接失败：' + ((r && r.error) || '未知错误'), true);
  }

  // 生成方案后，若配置了高德 Key，异步给每个站点补充附近真实 POI
  /* 按站点类型挑「这一站附近该吃什么、逛什么」：
     - 本身是美食站（小吃街）→ 补景点/商场/休闲，别再堆餐馆
     - 其他站点（人文/自然/拍照/亲子/夜景/休闲/小众）→ 补餐馆、咖啡、小店
     同时去掉景点自己的子景点（如「武侯祠-宋代石刻长廊」），
     并按类别限流，避免四个推荐全是火锅店。 */
  function nearbyTypesFor(stop) {
    return stop && stop.type === '美食'
      ? '060000|080000|110000'
      : '050000|060000|080000';
  }

  // 高德「购物/休闲」大类里混着五金店、代步车、视力康复这类跟游玩无关的门店，直接剔掉
  var NEARBY_NOISE = /五金|代步车|轮椅|视力|康复|健身|药房|药店|诊所|口腔|牙科|门诊|医院|维修|汽修|轮胎|建材|灯饰|窗帘|布艺|家政|月嫂|搬家|营业厅|银行|ATM|保险|中介|地产|学校|培训|教育|宠物|打印|图文|快递|驿站|菜鸟|停车|充电桩/;

  function pickNearby(list, stop) {
    var isFood = stop && stop.type === '美食';
    var order = isFood
      ? { '逛': 0, '打卡': 1, '歇脚': 2, '吃': 3 }
      : { '吃': 0, '歇脚': 1, '逛': 2, '打卡': 3 };
    var sorted = (list || []).filter(function (p) {
      if (!p || !p.name) return false;
      if (NEARBY_NOISE.test(p.name)) return false;
      if (p.kind === '打卡' && String(p.name).indexOf(stop.name) >= 0) return false;
      if (stop.name && p.name === stop.name) return false;
      return true;
    }).sort(function (a, b) {
      // 高德有评分说明是被人真去过的店；五金店、代步车这类没评分，自然排到后面
      var ra = a.rating > 0 ? 1 : 0;
      var rb = b.rating > 0 ? 1 : 0;
      if (ra !== rb) return rb - ra;
      if (ra && rb && Math.abs(a.rating - b.rating) >= 0.3) return b.rating - a.rating;
      var ka = order[a.kind] == null ? 9 : order[a.kind];
      var kb = order[b.kind] == null ? 9 : order[b.kind];
      if (ka !== kb) return ka - kb;
      return (a.distanceKm || 0) - (b.distanceKm || 0);
    });
    var counts = {}, out = [];
    for (var i = 0; i < sorted.length && out.length < 4; i++) {
      var k = sorted[i].kind || '体验';
      if ((counts[k] || 0) >= 2) continue;
      counts[k] = (counts[k] || 0) + 1;
      out.push(sorted[i]);
    }
    return out;
  }

  async function enrichNearbyWithAmap(plan, target) {
    if (!plan || !window.txDesktop || !window.txDesktop.amapAround || !window.txDesktop.amapStatus) return;
    var st;
    try { st = await window.txDesktop.amapStatus(); } catch (e) { return; }
    if (!st || !st.keySet) return;
    // 个人认证开发者「周边搜索」约 100 次/日：单次方案最多补 12 个站点，同坐标结果走内存缓存
    var MAX_CALLS = 12;
    var cache = state.amap.cache || (state.amap.cache = {});
    var changed = false, calls = 0, quotaHit = '', qpsHit = '';
    for (var i = 0; i < (plan.stops || []).length; i++) {
      var s = plan.stops[i];
      if (!s.lat || !s.lng || s.type === '枢纽') continue;
      var ck = s.lat.toFixed(3) + ',' + s.lng.toFixed(3) + '@' + nearbyTypesFor(s);
      var pois;
      if (cache[ck]) {
        pois = pickNearby(cache[ck], s);
      } else {
        if (calls >= MAX_CALLS) break;
        var r;
        try {
          r = await window.txDesktop.amapAround({
            lat: s.lat, lng: s.lng, city: s.city,
            radius: 2000,
            types: nearbyTypesFor(s)
          });
        } catch (e) {
          r = { ok: false, error: String(e && e.message || e) };
        }
        calls++;
        if (!r || !r.ok) {
          // 主进程已对 QPS 限流做过退避重试；这里只区分「当日额度用完」和「瞬时太频繁」
          var msg = String((r && r.error) || '');
          if (/当日|额度|DAILY_QUERY/i.test(msg)) { quotaHit = msg; break; }
          if (/QPS|频繁/.test(msg)) { qpsHit = msg; }
          continue;
        }
        if (!r.pois || !r.pois.length) continue;
        var inRange = r.pois.filter(function (p) { return p.distanceKm <= 2; });
        cache[ck] = inRange;
        pois = pickNearby(inRange, s);
      }
      if (!pois || !pois.length) continue;
      if (TX.applyAmapNearby(plan, s.name, pois)) changed = true;
    }
    state.amap.calls = (state.amap.calls || 0) + calls;
    if (changed) {
      TX.save();
      render();
      toast(quotaHit
        ? '高德当日额度已用完，已用内置数据补足剩余站点'
        : '已用高德补充各站点附近的真实店铺');
    } else if (quotaHit) {
      toast('高德当日搜索额度已用完，本次使用内置数据', true);
    } else if (qpsHit) {
      toast('高德请求太频繁，先用内置数据顶上，稍后可再补全', true);
    }
  }

  async function openAISettings() {
    if (!window.txDesktop || !window.txDesktop.getSettings) {
      toast('请在桌面版中配置 AI 服务', true); return;
    }
    var s;
    try { s = await window.txDesktop.getSettings(); }
    catch (e) { toast('读取 AI 设置失败', true); return; }
    showModal('<h3>AI 服务设置（核心规划引擎）</h3>' +
      '<p class="m-sub">支持 OpenAI 兼容的 chat completions 接口。' + (IS_WEB ? '密钥只存在你自己的浏览器里，每次请求由浏览器直接发往你填写的服务地址；接口需要允许网页跨域调用。' : '密钥写入本机 SQLite，由主进程保存与调用，不会下发到页面或其他成员。') + '</p>' +
      '<div class="ai-presets"><div class="ap-title">常见服务商（点一下自动填入接口地址和模型，再粘你自己的密钥）</div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="ai-preset" data-base="https://api.deepseek.com" data-model="deepseek-flash" data-name="DeepSeek">DeepSeek</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="ai-preset" data-base="https://dashscope.aliyuncs.com/compatible-mode/v1" data-model="qwen-plus" data-name="通义千问">通义千问</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="ai-preset" data-base="https://open.bigmodel.cn/api/paas/v4" data-model="glm-4-flash" data-name="智谱 GLM">智谱 GLM</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="ai-preset" data-base="https://api.openai.com/v1" data-model="gpt-4o-mini" data-name="OpenAI">OpenAI</button></div>' +
      '<div class="form-row"><label class="field-label">接口根地址</label>' +
      '<input class="input" id="ai-base-url" value="' + esc(s.baseUrl || '') + '" placeholder="https://api.deepseek.com"></div>' +
      '<div class="form-row"><label class="field-label">模型名称</label>' +
      '<input class="input" id="ai-model" value="' + esc(s.model || '') + '" placeholder="deepseek-flash"></div>' +
      '<div class="form-row"><label class="field-label">API 密钥 <span class="tiny muted" style="font-weight:400">（在服务商控制台申请的 Key，不是登录密码）</span></label>' +
      '<input class="input" id="ai-api-key" type="password" value="' + esc(s.apiKey || '') + '" placeholder="sk-...（DeepSeek 等以 sk- 开头）" autocomplete="off"></div>' +
      '<div class="hint">AI 规划是生成路线的核心步骤：决定去哪些点、先后顺序、每天怎么分，并写出每站玩法与建议。切换服务商后建议点「测试连接」；测试与正式规划都会在本地留下调用记录（不含密钥）。未配置密钥、密钥失效或断网时无法生成新路线，但已填写的表单与历史方案会保留。</div>' +
      '<div class="m-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal">取消</button>' +
      '<button class="btn btn-ghost" data-action="ai-test">测试连接</button>' +
      '<button class="btn btn-primary" data-action="ai-settings-save">保存设置</button></div>');
  }

  // 首次使用 / 未填密钥时的说明：AI 密钥是什么、为什么应用不带、怎么申请怎么填
  function openAIHelp() {
    showModal('<h3>AI 是核心规划引擎，需要先填「AI 密钥」</h3>' +
      '<p class="m-sub">「同行」的路线不是用固定规则拼出来的：去哪些候选点、先去哪再去哪、每天怎么分、每天怎么玩，都由 AI 规划。所以没有可用的 AI，就无法生成新路线（程序不会用本地规则悄悄替代）；已填写的表单和已有方案都会保留。</p>' +
      '<p class="m-sub">「AI 密钥」不是本应用的账号或密码，而是你在 AI 模型服务商（DeepSeek、通义千问、智谱、OpenAI 等）控制台申请的一串调用凭证，通常以 <code>sk-</code> 开头，按用量从你的服务商账户扣费（规划一条路线约几毛钱）。</p>' +
      '<div class="help-list">' +
      '<div><span class="h-num">1</span><span><b>为什么应用不内置 AI 密钥</b>AI 调用按 token 计费并绑定个人账户，公共 Key 会被刷爆或随时失效，所以只保留「本人填本人的 Key」，并只保存在本机（SQLite，加密存储）。</span></div>' +
      '<div><span class="h-num">2</span><span><b>怎么申请（以 DeepSeek 为例）</b>打开 <code>platform.deepseek.com</code> → 注册登录 → 左侧「API keys」→ 创建 API key → 立即复制 <code>sk-...</code>（只显示一次）→ 在「充值」里充少量余额。</span></div>' +
      '<div><span class="h-num">3</span><span><b>在应用里怎么填</b>点右上角「AI 设置」→ 点一下「DeepSeek」自动填好接口地址 <code>https://api.deepseek.com</code> 和模型 <code>deepseek-flash</code> → 粘贴你的密钥 → 点「测试连接」→ 保存。</span></div>' +
      '<div><span class="h-num">4</span><span><b>填好后怎么用</b>回到「自己出发」或房间，点「生成旅行路线」/「生成路线方案」，AI 会决定行程顺序与分天并写出每站玩法；交通、费用、顺路推荐由程序按坐标核算和补充。</span></div>' +
      '</div>' +
      '<div class="m-actions"><button class="btn btn-ghost" data-action="close-modal">稍后再说</button>' +
      '<button class="btn btn-primary" data-action="ai-help-settings">去填写 AI 设置 →</button></div>');
  }

  async function saveAISettings() {
    var baseUrl = document.getElementById('ai-base-url').value.trim();
    var model = document.getElementById('ai-model').value.trim();
    var apiKey = document.getElementById('ai-api-key').value.trim();
    if (!baseUrl || !model) { toast('请填写接口地址与模型名称', true); return; }
    try {
      await window.txDesktop.setSettings({ baseUrl: baseUrl, model: model, apiKey: apiKey });
      closeModal();
      state.aiNotice = IS_WEB ? 'AI 设置已保存到本机浏览器' : 'AI 设置已保存到本机 SQLite';
      if (state.genError && isKeyError(state.genError.code)) state.genError = null;
      render();
      toast('AI 设置已保存，现在可以点「生成旅行路线」让 AI 规划了');
    } catch (e) { toast('保存失败：' + String(e && e.message || e), true); }
  }

  async function testAISettings() {
    var baseUrl = document.getElementById('ai-base-url').value.trim();
    var model = document.getElementById('ai-model').value.trim();
    var apiKey = document.getElementById('ai-api-key').value.trim();
    if (!baseUrl || !model || !apiKey) { toast('请先填完接口地址、模型与密钥', true); return; }
    try {
      await window.txDesktop.setSettings({ baseUrl: baseUrl, model: model, apiKey: apiKey });
      toast('正在测试 AI 规划能力…');
      var r = await window.txDesktop.aiTest();
      if (r && r.ok) toast('连接成功，AI 规划引擎可用（' + (r.model || model) + '）');
      else toast('测试失败：' + String((r && (r.error || r.message)) || '未知错误'), true);
    } catch (e) { toast('测试失败：' + String(e && e.message || e), true); }
  }

  async function acceptSelected() {
    var cur = currentPlan();
    if (!cur.plan) return;
    var sel = getSel(selKey(cur.target, cur.plan));
    var ids = Object.keys(sel).filter(function (k) { return sel[k]; });
    if (!ids.length) { toast('先勾选想加入的推荐', true); return; }
    await runPlanFlow(cur.target === 'solo' ? 'solo' : 'room', {
      acceptedIds: ids,
      reason: '采纳 ' + ids.length + ' 个顺路推荐，由 AI 重新规划',
      successText: function (plan) { return '已加入 ' + ids.length + ' 个地点，AI 生成 V' + plan.version; }
    });
  }
  async function runFitCompact() {
    var cpFc = currentPlan();
    if (!cpFc.plan || cpFc.target !== 'solo') { toast('多人房间请在偏好里把节奏改为「紧凑」后重新生成', true); return; }
    var fitFc = cpFc.plan.dayFit || {};
    var targetDays = fitFc.targetDays || cpFc.plan.days.length;
    var dfc = soloDraft();
    dfc.form.pace = '紧凑';
    await runPlanFlow('solo', {
      reason: '改为紧凑节奏，由 AI 尝试压回 ' + targetDays + ' 天',
      successText: function (plan) {
        return plan.days.length <= targetDays
          ? '已改为紧凑节奏，AI 把行程控制在 ' + plan.days.length + ' 天'
          : '已改为紧凑节奏，当前点位仍需 ' + plan.days.length + ' 天，可按新提示再删减';
      }
    });
  }

  async function runFitTrim(mode) {
    var cpFt = currentPlan();
    if (!cpFt.plan || cpFt.target !== 'solo' || !cpFt.plan.dayFit) return;
    var fitFt = cpFt.plan.dayFit;
    var namesFt = fitFt.removeList.map(function (x) { return x.name; });
    if (mode === 'all') namesFt = namesFt.concat(fitFt.wishRemoveList.map(function (x) { return x.name; }));
    if (!namesFt.length) return;
    var dft = soloDraft();
    dft.form.wishes = (dft.form.wishes || []).filter(function (w) { return namesFt.indexOf(w) < 0; });
    await runPlanFlow('solo', {
      removeNames: namesFt,
      reason: '按建议去掉 ' + namesFt.length + ' 个点（' + namesFt.slice(0, 4).join('、') + (namesFt.length > 4 ? ' 等' : '') + '），由 AI 压回 ' + fitFt.targetDays + ' 天',
      successText: function (plan) {
        return plan.days.length <= fitFt.targetDays
          ? '已去掉 ' + namesFt.length + ' 个点，AI 把行程排回 ' + plan.days.length + ' 天'
          : '已去掉 ' + namesFt.length + ' 个点，当前仍需 ' + plan.days.length + ' 天';
      }
    });
  }

  function render() {
    state.map = null;
    if (state.view === 'home') renderHome();
    else if (state.view === 'budget') renderBudget();
    else if (state.view === 'solo') renderSolo();
    else if (state.view === 'room') renderRoom();
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.getAttribute('data-action');
    if (el.tagName === 'A') e.preventDefault();
    var room = state.roomCode ? TX.getRoom(state.roomCode) : null;
    switch (a) {
      case 'modal-mask': if (e.target === el) closeModal(); break;
      case 'close-modal': closeModal(); break;
      case 'go-home': state.view = 'home'; state.viewingVersion = null; state.activeTab = 'timeline'; render(); window.scrollTo(0, 0); break;
      case 'mode-budget':
      case 'budget-mode': state.view = 'budget'; render(); window.scrollTo(0, 0); break;
      case 'mode-solo': state.view = 'solo'; state.viewingVersion = null; state.activeTab = 'timeline'; render(); window.scrollTo(0, 0); break;
      case 'budget-city': {
        collectBudgetForm();
        var c = el.getAttribute('data-value'), arr = state.budget.cities;
        var at = arr.indexOf(c); if (at >= 0) arr.splice(at, 1); else arr.push(c);
        render(); break;
      }
      case 'budget-interest': {
        collectBudgetForm();
        var it = el.getAttribute('data-value'), ia = state.budget.interests;
        var ix = ia.indexOf(it); if (ix >= 0) ia.splice(ix, 1); else ia.push(it);
        render(); break;
      }
      case 'budget-recommend': doBudgetRecommend(); break;
      case 'budget-apply': applyBudgetResult(); break;
      case 'budget-copy': copyText(budgetResultText(), '预算推荐已复制'); break;
      case 'mode-multi': {
        var nr = TX.createRoom('我');
        state.view = 'room'; state.roomCode = nr.code; state.viewingVersion = null; state.activeTab = 'timeline';
        render(); window.scrollTo(0, 0);
        toast('房间已创建，邀请码 ' + nr.code + '，快发给同伴吧');
        break;
      }
      case 'join-room': {
        var codeEl = document.getElementById('join-code'), nameEl = document.getElementById('join-name');
        var code = (codeEl && codeEl.value || '').trim().toUpperCase();
        if (!code) { toast('请输入邀请码', true); return; }
        var jr = TX.joinRoom(code, nameEl && nameEl.value);
        if (!jr.ok) { toast(jr.error, true); return; }
        state.view = 'room'; state.roomCode = code; state.viewingVersion = null; state.activeTab = 'timeline';
        render(); window.scrollTo(0, 0);
        toast('已进入房间 ' + code + '，先填一下你的偏好吧');
        break;
      }
      case 'open-room': {
        var c = el.getAttribute('data-code');
        var or = TX.ensureJoin(c, '');
        if (!or) { toast('房间不存在', true); return; }
        state.view = 'room'; state.roomCode = c; state.viewingVersion = null; state.activeTab = 'timeline';
        render(); window.scrollTo(0, 0);
        break;
      }
      case 'show-db-location': {
        if (window.txDesktop && window.txDesktop.showDatabaseLocation) window.txDesktop.showDatabaseLocation();
        else toast('网页版数据保存在浏览器本地存储，没有数据库文件', true);
        break;
      }
      case 'show-rooms': state.view = 'home'; render(); window.scrollTo(0, 0); toast('房间列表在首页右下角'); break;
      case 'show-help':
        showModal('<h3>怎么用</h3><p class="m-sub">' + (IS_WEB ? '这是可以直接打开的网页版，房间、成员、方案版本和 AI 调用记录都保存在你自己的浏览器里。' : '这是可安装的桌面应用，房间、成员、方案版本和 AI 调用记录都保存在本机 SQLite 数据库。') + '</p>' +
          '<div class="help-list">' +
          '<div><span class="h-num">1</span><span><b>没想好去哪</b>点「按预算推荐」，填总预算、人数、候选城市，算法按人均上限挑出预算内最值得去的城市组合，可一键带入生成完整路线。</span></div>' +
          '<div><span class="h-num">2</span><span><b>两种路线</b>表单顶部可切「同城多点打卡」或「跨城旅行」。同城填具体起点、要玩的城市和一串想去的点，默认排成回到起点的环线；点太多会自动拆成几天。</span></div>' +
          '<div><span class="h-num">2</span><span><b>多人</b>点「和同伴一起」创建房间，把 6 位邀请码发给同伴。</span></div>' +
          '<div><span class="h-num">3</span><span><b>' + (IS_WEB ? '同一浏览器演示多人' : '一台电脑演示多人') + '</b>在房间页点「新标签页以同伴身份加入」，每个标签页就是一位独立成员，数据实时同步。</span></div>' +
          '<div><span class="h-num">4</span><span><b>跨设备传递</b>导出「房间快照」文件，对方在首页导入，即可接着协作。</span></div>' +
          '<div><span class="h-num">5</span><span><b>方案迭代</b>后来者提交偏好后，房间顶部会提示可更新；点更新生成 V2、V3，历史版本与差异都能回看。</span></div>' +
          '<div><span class="h-num">6</span><span><b>AI 规划（核心）</b>点「生成旅行路线」后，AI 读取你的清单、候选地点、距离和预算，决定去哪些点、先去哪、每天怎么分，并写出每站玩法与建议；交通与费用由程序按坐标核算。先在顶部「AI 设置」填你自己的 <b>AI 密钥</b>（DeepSeek、通义千问等服务商控制台申请的 API Key，如 <code>sk-...</code>，按量计费，不是本应用账号）。没有可用 AI 时无法生成新路线（不会用规则算法替代），已填内容与历史方案保留。</span></div>' +
          '<div><span class="h-num">7</span><span><b>站点附近</b>每个站点的「这站附近能吃什么、逛什么」按该站坐标找 1–2 公里的具体店，不同站点内容不同。不配 Key 也能用内置 110 个真实店铺；想要更实时可在「高德设置」填 Web 服务 Key。</span></div>' +
          '<div><span class="h-num">8</span><span><b>数据说明</b>' + (IS_WEB ? '房间、成员、方案与 AI 调用记录保存在本机浏览器（localStorage），不上传服务器；换浏览器、清缓存或换设备都看不到原有数据，需要跨设备请用「导出房间快照」。' : '房间、成员、方案与 AI 调用记录保存在本机 SQLite 数据库；密钥由主进程加密保存，不会发给同伴。') + '</span></div>' +
          '</div><div class="m-actions"><button class="btn btn-primary" data-action="close-modal">知道了</button></div>');
        break;
      case 'add-wish': {
        var k1 = el.getAttribute('data-form-key');
        (state.drafts[k1].wishes = state.drafts[k1].wishes || []).push(''); render(); break;
      }
      case 'remove-wish': {
        var k2 = el.getAttribute('data-form-key'), i2 = +el.getAttribute('data-index');
        state.drafts[k2].wishes.splice(i2, 1);
        if (!state.drafts[k2].wishes.length) state.drafts[k2].wishes.push('');
        render(); break;
      }
      case 'toggle-interest': {
        var k3 = el.getAttribute('data-form-key'), v = el.getAttribute('data-value'), d3 = state.drafts[k3];
        d3.interests = d3.interests || [];
        var ix = d3.interests.indexOf(v);
        if (ix >= 0) d3.interests.splice(ix, 1); else d3.interests.push(v);
        render(); break;
      }
      case 'set-seg': {
        var sk = el.getAttribute('data-form-key'), sg = el.getAttribute('data-seg'), sv = el.getAttribute('data-value');
        state.drafts[sk][sg] = sg === 'returnToStart' ? sv === 'true' : sv;
        render(); break;
      }
      case 'bulk-wish': {
        var bk1 = el.getAttribute('data-form-key');
        state.bulkWish = state.bulkWish === bk1 ? null : bk1;
        render(); break;
      }
      case 'apply-bulk': {
        var bk2 = el.getAttribute('data-form-key');
        var ta = document.querySelector('textarea[data-field="bulk"][data-form-key="' + bk2 + '"]');
        var items = String((ta && ta.value) || '').split(/[\n,，、;；]+/)
          .map(function (x) { return x.trim(); }).filter(Boolean);
        if (!items.length) { toast('先粘贴或输入想去的地点', true); break; }
        var curW = (state.drafts[bk2].wishes || []).filter(function (w) { return String(w || '').trim(); });
        items.forEach(function (it) { if (curW.indexOf(it) < 0) curW.push(it); });
        state.drafts[bk2].wishes = curW;
        state.bulkWish = null;
        render();
        toast('已加入 ' + items.length + ' 个地点，共 ' + curW.length + ' 个');
        break;
      }
      case 'generate': doGenerate(); break;
      case 'fit-compact': runFitCompact(); break;
      case 'fit-trim': runFitTrim(el.getAttribute('data-mode') || 'rec'); break;
      case 'ai-settings': openAISettings(); break;
      case 'ai-help-settings': closeModal(); openAISettings(); break;
      case 'ai-preset': {
        var pBase = document.getElementById('ai-base-url'), pModel = document.getElementById('ai-model');
        if (pBase) pBase.value = el.getAttribute('data-base') || '';
        if (pModel) pModel.value = el.getAttribute('data-model') || '';
        toast('已填入 ' + (el.getAttribute('data-name') || '该服务商') + ' 的接口地址和模型，接着粘贴你的密钥');
        break;
      }
      case 'amap-settings': openAmapSettings(); break;
      case 'amap-save': saveAmapSettings(); break;
      case 'amap-test': testAmapSettings(); break;
      case 'ai-settings-save': saveAISettings(); break;
      case 'ai-test': testAISettings(); break;
      case 'save-form': {
        if (!room) break;
        var rd = roomDraft(room);
        var sr = TX.submitForm(room.code, rd.form);
        if (!sr.ok) { toast(sr.error, true); break; }
        render(); toast('偏好已保存，' + (room.plans.length ? '可以更新方案了' : '可以生成方案了'));
        break;
      }
      case 'reset-solo':
        showModal('<h3>清空单人方案？</h3><p class="m-sub">会删除当前填写内容和全部历史版本，且不可恢复。</p>' +
          '<div class="m-actions"><button class="btn btn-ghost" data-action="close-modal">取消</button>' +
          '<button class="btn btn-danger" data-action="confirm-reset">确认清空</button></div>');
        break;
      case 'confirm-reset':
        TX.resetSolo(); state.drafts.solo = null; delete state.drafts.solo; state.viewingVersion = null; state.selected = {};
        closeModal(); render(); toast('已清空'); break;
      case 'toggle-rec': {
        var cp = currentPlan(); if (!cp.plan) break;
        var sk = selKey(cp.target, cp.plan), s = getSel(sk), id = el.getAttribute('data-rec-id');
        s[id] = !s[id]; render(); break;
      }
      case 'accept-selected': acceptSelected(); break;
      case 'keep-original': {
        var cp2 = currentPlan(); if (!cp2.plan) break;
        TX.setDismissed(cp2.target, cp2.plan.version);
        render(); toast('已坚持原路线，推荐没有加入行程'); break;
      }
      case 'reconsider': {
        var cp3 = currentPlan(); if (!cp3.plan) break;
        cp3.plan.dismissed = false;
        (cp3.plan.recommendations || []).forEach(function (r) { r.dismissed = false; });
        TX.save(); render(); break;
      }
      case 'view-version': state.viewingVersion = +el.getAttribute('data-version'); state.selected = {}; render(); break;
      case 'back-latest': state.viewingVersion = null; state.selected = {}; render(); break;
      case 'tab': state.activeTab = el.getAttribute('data-tab'); render(); break;
      case 'rec-filter': state.recFilter = el.getAttribute('data-value'); render(); break;
      case 'copy-code': if (room) copyText(room.code, '邀请码已复制：' + room.code); break;
      case 'copy-link': {
        if (!room) break;
        var base = location.href.split('?')[0];
        copyText(base + '?room=' + room.code, '邀请链接已复制，发给同伴即可'); break;
      }
      case 'new-tab-join': {
        if (!room) break;
        var url = location.href.split('?')[0] + '?room=' + room.code + '&as=new';
        var w = window.open(url, '_blank');
        if (w) toast('已在新标签页以新成员身份打开，两个标签页数据会实时同步');
        else { copyText(url, '弹窗被拦截，链接已复制，请手动在新标签页打开'); }
        break;
      }
      case 'export-room': {
        if (!room) break;
        var json = TX.exportRoom(room.code);
        if (json) { download('同行-房间-' + room.code + '.json', json); toast('房间快照已导出'); }
        break;
      }
      case 'import-room': fileInput.click(); break;
      case 'toggle-lock': {
        if (!room) break;
        room.status = room.status === 'locked' ? 'open' : 'locked';
        TX.save(); render(); toast(room.status === 'locked' ? '房间已锁定' : '房间已解锁'); break;
      }
      case 'delete-room':
        if (!room) break;
        showModal('<h3>删除房间 ' + esc(room.code) + '？</h3><p class="m-sub">成员偏好、全部方案版本都会一并删除，且不可恢复。</p>' +
          '<div class="m-actions"><button class="btn btn-ghost" data-action="close-modal">取消</button>' +
          '<button class="btn btn-danger" data-action="confirm-delete">确认删除</button></div>');
        break;
      case 'confirm-delete':
        TX.deleteRoom(state.roomCode); state.roomCode = null; state.view = 'home';
        closeModal(); render(); toast('房间已删除'); break;
      case 'copy-plan': {
        var cp4 = currentPlan(); if (cp4.plan) copyText(planText(cp4.plan), '行程文本已复制'); break;
      }
      case 'export-plan': {
        var cp5 = currentPlan();
        if (cp5.plan) { download('同行-行程-V' + cp5.plan.version + '.txt', planText(cp5.plan), 'text/plain;charset=utf-8'); toast('行程已导出'); }
        break;
      }
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target, field = t.getAttribute && t.getAttribute('data-field');
    if (!field) return;
    // 预算推荐表单：边填边写回 state.budget，点选候选城市/偏好触发重绘时不会把已填内容冲掉
    if (field.indexOf('budget-') === 0) {
      var b = state.budget;
      if (field === 'budget-total') b.totalBudget = t.value;
      else if (field === 'budget-people') b.people = t.value;
      else if (field === 'budget-days') b.days = t.value;
      else if (field === 'budget-origin') b.originCity = String(t.value || '');
      return;
    }
    var key = t.getAttribute('data-form-key'), d = state.drafts[key];
    if (!d) return;
    if (field === 'wish') d.wishes[+t.getAttribute('data-index')] = t.value;
    else if (field === 'budget' || field === 'days') d[field] = t.value;
    else d[field] = t.value;
  });

  fileInput.addEventListener('change', function () {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      var r = TX.importRoom(String(reader.result));
      if (!r.ok) { toast(r.error, true); return; }
      TX.ensureJoin(r.room.code, '');
      state.view = 'room'; state.roomCode = r.room.code; state.viewingVersion = null; state.activeTab = 'timeline';
      render(); toast('房间 ' + r.room.code + ' 已导入');
    };
    reader.readAsText(f, 'utf-8');
    fileInput.value = '';
  });

  /* 其他标签页数据变化时自动刷新当前界面 */
  TX.onSync(function () { render(); });

  /* 启动时处理邀请链接 */
  function boot() {
    var q = new URLSearchParams(location.search);
    var code = (q.get('room') || '').trim().toUpperCase();
    if (code) {
      if (q.get('as') === 'new') TX.forceNewIdentity(code);
      var r = TX.ensureJoin(code, '');
      if (r) {
        state.view = 'room'; state.roomCode = code; state.activeTab = 'timeline';
        render();
        toast('已通过邀请链接进入房间 ' + code);
        return;
      }
      toast('邀请码无效或房间不存在', true);
    }
    render();
  }

  window.TX_UI = {
    state: state,
    toast: toast,
    showModal: showModal,
    render: render,
    currentPlan: currentPlan,
    planText: planText
  };
  boot();
})();
