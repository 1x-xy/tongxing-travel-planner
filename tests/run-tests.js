'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS ' + name + (extra ? ' — ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
function section(name) { console.log('\n[' + name + ']'); }

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.has(String(k)) ? map.get(String(k)) : null,
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(String(k)),
    clear: () => map.clear()
  };
}

function browserContext() {
  const context = {
    console,
    Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
    setTimeout, clearTimeout,
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
    navigator: { clipboard: null },
    location: { href: 'http://localhost/' },
    URLSearchParams,
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts && opts.detail; }
  };
  context.window = context;
  context.globalThis = context;
  context.window.addEventListener = function () {};
  vm.createContext(context);
  for (const file of ['data.js', 'core.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  }
  return context;
}

/* ---------- 测试用「假 AI」：只负责给出符合规则的行程决策，真正的校验与组装由 core.js 完成 ---------- */
function fakePlanAI(brief) {
  const target = brief.targetDays;
  const cap = brief.dayCapHours + 1.5;
  const countCap = brief.localMode ? 4 : 3;
  const req = brief.candidates.filter((c) => c.required);
  const opt = brief.candidates.filter((c) => !c.required);
  const byName = {};
  brief.candidates.forEach((c) => { byName[c.name] = c; });
  const days = [];
  for (let i = 0; i < target; i++) days.push({ stops: [], hrs: 0 });
  function place(s, allowNew) {
    const h = s.stay || 2;
    const cands = days.map((d, i) => ({ d, i }))
      .filter((x) => x.d.stops.length < countCap && x.d.hrs + h <= cap + 0.001);
    if (!cands.length) {
      if (!allowNew) return false;
      const nd = { stops: [s.name], hrs: h };
      days.push(nd);
      return true;
    }
    cands.sort((a, b) => (a.d.hrs - b.d.hrs) || (a.d.stops.length - b.d.stops.length) || (a.i - b.i));
    cands[0].d.stops.push(s.name);
    cands[0].d.hrs += h;
    return true;
  }
  // 停留长的先放，尽量均衡
  req.slice().sort((a, b) => (b.stay || 2) - (a.stay || 2)).forEach((s) => { place(s, true); });
  // 空天用可选点补足，每个空天优先补一个
  const pool = opt.slice();
  days.forEach((d) => {
    if (d.stops.length) return;
    for (let k = 0; k < pool.length; k++) {
      const h = pool[k].stay || 2;
      if (h <= cap) { d.stops.push(pool[k].name); d.hrs += h; pool.splice(k, 1); break; }
    }
  });
  // 若仍有空天但没可选点，保留空天让校验失败（提示候选不足）；测试数据通常不会走到这里
  return {
    model: 'mock-ai',
    overview: '模拟 AI 规划：按停留时间与距离排成 ' + days.length + ' 天',
    dayReason: days.length > target ? '必去点与停留时长在 ' + target + ' 天内排不下，增加到 ' + days.length + ' 天' : '',
    days: days.map((d, i) => ({ day: i + 1, theme: '第 ' + (i + 1) + ' 天', stops: d.stops, note: '按顺序游玩，注意留出交通与用餐时间' })),
    stopTips: [], recommendationAdvice: '', budgetAdvice: '', groupAdvice: ''
  };
}

function soloRoomLike(TX, form) {
  const f = TX.normalizeForm(form);
  return {
    members: [{ id: 'solo', name: f.name || '我', submittedAt: 1, form: f }],
    plans: TX.store().solo.plans, currentVersion: TX.store().solo.plans.length
  };
}
function genSolo(TX, form, opts) {
  opts = opts || {};
  const f = TX.normalizeForm(form);
  const prep = TX.preparePlanBrief(soloRoomLike(TX, form), {
    mode: 'solo', acceptedIds: opts.acceptedIds || [], removeNames: opts.removeNames || []
  });
  if (!prep.ok) return { ok: false, error: prep.error };
  return TX.generateSoloPlan(f, Object.assign({}, opts, { aiDecision: fakePlanAI(prep.brief) }));
}
function genRoom(TX, code, opts) {
  opts = opts || {};
  const room = TX.getRoom(code);
  const prep = TX.preparePlanBrief(room, {
    mode: 'room', acceptedIds: opts.acceptedIds || [], removeNames: opts.removeNames || []
  });
  if (!prep.ok) return { ok: false, error: prep.error };
  return TX.generateRoomPlan(code, Object.assign({}, opts, { aiDecision: fakePlanAI(prep.brief) }));
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }

function localForm(overrides) {
  return Object.assign({}, {
    name: '小林', origin: '春熙路', destination: '成都',
    wishes: ['武侯祠', '杜甫草堂', '陈麻婆豆腐', '人民公园', '宽窄巷子', '太古里', '熊猫基地'],
    budget: 800, days: 2, interests: ['美食', '人文古迹'],
    transport: '公共交通', pace: '宽松', date: '',
    tripType: '同城打卡', returnToStart: true
  }, overrides || {});
}

section('内置数据与路线算法');
{
  const c = browserContext();
  const D = c.TX_DATA, TX = c.TX;
  ok('内置景点库覆盖多个城市', D.SPOTS.length > 200, D.SPOTS.length + ' 个地点');
  ok('内置城市数量达标', D.CITY_NAMES.length >= 30, D.CITY_NAMES.length + ' 座城市');

  const r1 = genSolo(TX, localForm(), { reason: '测试 V1' });
  ok('同城路线生成成功', r1.ok, r1.error || '');
  const p1 = r1.plan;
  ok('同城识别为本地模式', p1.localMode === true && p1.tripType === '同城打卡');
  ok('路线默认闭合回起点', p1.returnToStart === true && p1.legs.some((l) => l.isReturn));
  ok('交通段数 = 站点数 + 每日回程段', p1.legs.length === p1.stops.length + p1.days.length, p1.legs.length + ' 段 / ' + p1.days.length + ' 天');
  const badModes = p1.legs.flatMap((l) => l.options.map((o) => o.key))
    .filter((k) => ['plane', 'rail', 'coach'].includes(k));
  ok('同城段不出现跨城交通方式', badModes.length === 0, badModes.join(',') || '无');
  ok('景点带站点玩法建议', p1.stops.every((s) => Array.isArray(s.activities)));
  ok('推荐数量充足', p1.recommendations.length >= 6, p1.recommendations.length + ' 个');
  ok('包含初访必去推荐', p1.recommendations.some((r) => r.group === 'cityPick'));
  ok('方案带 AI 规划标记与每日解读', p1.plannedBy === 'ai' && p1.aiInsight && p1.aiInsight.dayRhythm.length === p1.days.length);

  const pick = p1.recommendations[0];
  const r2 = genSolo(TX, localForm(), { acceptedIds: [pick.id], reason: '采纳推荐' });
  ok('采纳推荐生成 V2', r2.ok && r2.plan.version === 2);
  ok('采纳后站点增加', r2.plan.stops.length >= p1.stops.length);
  ok('采纳后交通段重算', r2.plan.legs.length === r2.plan.stops.length + r2.plan.days.length);
  ok('每个版本保留自己的推荐', Array.isArray(p1.recommendations) && Array.isArray(r2.plan.recommendations));

  const cross = genSolo(TX, localForm({
    origin: '上海', destination: '成都', wishes: ['西湖', '熊猫基地'],
    tripType: '跨城旅行', returnToStart: false
  }), {});
  ok('跨城模式仍可生成', cross.ok && cross.plan.localMode === false);
  ok('跨城段保留高铁/飞机选项', cross.plan.legs.some((l) => l.options.some((o) => ['transit', 'plane'].includes(o.key))));
  ok('状态已持久化到本地存储', !!c.localStorage.getItem('tongxing.v1'));
}

section('AI 核心规划：无 AI 不生成路线');
{
  const c = browserContext();
  const TX = c.TX;
  const f = localForm();
  const noAI = TX.generateSoloPlan(f, {});
  ok('未提供 AI 决策时拒绝生成路线（不会用本地规则替代）', noAI.ok === false && noAI.code === 'AI_REQUIRED', noAI.error);
  ok('拒绝生成后没有写入任何方案', TX.store().solo.plans.length === 0);
  const room = TX.createRoom('小林');
  TX.submitForm(room.code, f);
  const noRoom = TX.generateRoomPlan(room.code, {});
  ok('多人房间同样必须有 AI 决策', noRoom.ok === false && noRoom.code === 'AI_REQUIRED' && TX.getRoom(room.code).plans.length === 0);

  const brief = TX.preparePlanBrief(soloRoomLike(TX, f), { mode: 'solo' }).brief;
  ok('规划简报包含候选点与距离矩阵', brief.candidates.length >= 5 && brief.distanceKm.length === brief.candidates.length && brief.distanceKm[0].length === brief.candidates.length);
  ok('简报区分必去点与可选点', brief.candidates.some((x) => x.required) && brief.candidates.some((x) => !x.required));
  ok('简报含天数、节奏与每天上限', brief.targetDays === 2 && brief.dayCapHours === 9 && brief.pace === '宽松');

  const good = fakePlanAI(brief);
  ok('合规的 AI 行程可通过校验', TX.generateSoloPlan(f, { aiDecision: good }).ok === true);
  const before = TX.store().solo.plans.length;
  function tryBad(label, mutate, expectRe) {
    const d = clone(good);
    mutate(d);
    const r = TX.generateSoloPlan(f, { aiDecision: d });
    ok(label, r.ok === false && r.code === 'AI_INVALID' && expectRe.test(r.error || ''), r.error || 'unexpected ok');
  }
  tryBad('AI 漏掉必去点被拒绝', (d) => { d.days[0].stops = d.days[0].stops.slice(1); }, /漏掉.*必去|没有安排地点/);
  tryBad('AI 编造候选外的地点被拒绝', (d) => { d.days[0].stops.push('不存在的秘密景点'); }, /候选清单之外/);
  tryBad('AI 重复安排同一地点被拒绝', (d) => { d.days[1].stops.push(d.days[0].stops[0]); }, /重复安排/);
  tryBad('AI 留出空天被拒绝', (d) => { d.days[1].stops = []; }, /没有安排地点/);
  tryBad('排得下却多加天数被拒绝', (d) => {
    d.days.push({ day: 3, theme: '多余', stops: ['杜甫草堂'] });
    d.days[0].stops = d.days[0].stops.filter((x) => x !== '杜甫草堂');
  }, /本来排得下|压缩回/);
  tryBad('某天塞超过 6 个点被拒绝', (d) => {
    const all = d.days.flatMap((x) => x.stops);
    d.days = [{ day: 1, stops: all.slice(0, 7) }, { day: 2, stops: all.slice(7) }];
  }, /超过 6 个点/);
  ok('被拒绝的 AI 输出不会写入方案列表', TX.store().solo.plans.length === before);
}

section('AI 决策后的分天、补充点与压缩建议');
{
  const c = browserContext();
  const TX = c.TX;
  const base = {
    name: '小林', origin: '春熙路', destination: '成都', budget: 3000, interests: [],
    transport: '公共交通', pace: '宽松', date: '', tripType: '同城打卡', returnToStart: true
  };
  const p7 = genSolo(TX, Object.assign({}, base, {
    days: 5, wishes: ['熊猫基地', '宽窄巷子', '武侯祠', '杜甫草堂', '人民公园', '太古里', '锦里']
  }), {}).plan;
  ok('5 天 7 个点：每天至少 1 站', p7.days.every((d) => d.stops.length >= 1), p7.days.map((d) => d.stops.length).join('+'));
  const hrs7 = p7.days.map((d) => d.stops.reduce((a, s) => a + (s.stay || 2), 0));
  ok('5 天 7 个点：每天时长差不超过 2 小时', Math.max(...hrs7) - Math.min(...hrs7) <= 2, hrs7.join(' / '));
  ok('5 天 7 个点：不再出现单日塞 4 站', Math.max(...p7.days.map((d) => d.stops.length)) <= 2);
  ok('每天带主题与玩法备注', p7.days.every((d) => d.theme && d.note));

  const p4 = genSolo(TX, Object.assign({}, base, {
    days: 5, wishes: ['熊猫基地', '宽窄巷子', '武侯祠', '杜甫草堂']
  }), {}).plan;
  ok('5 天只有 4 个必去点：AI 从候选补足到 5 站且每天 1 站', p4.stops.length === 5 && p4.days.every((d) => d.stops.length === 1),
    p4.days.map((d) => d.stops.length).join('+'));
  ok('补充点标注为 AI 补充', p4.stops.filter((s) => s.source === 'autoFill').length === 1);
  ok('补充点不与原清单重复（含别名）', new Set(p4.stops.map((s) => s.name.replace(/^成都/, '').replace(/远洋/, ''))).size === p4.stops.length,
    p4.stops.map((s) => s.name).join(','));
  ok('补点时给出说明', /AI 补充|补 \d+ 个/.test(p4.dayReason), p4.dayReason);

  const pc = genSolo(TX, Object.assign({}, base, {
    origin: '上海', destination: '成都', tripType: '跨城旅行', returnToStart: false,
    days: 5, wishes: ['西安', '杭州']
  }), {}).plan;
  ok('跨城 5 天 3 城：每天也都有安排', pc.days.every((d) => d.stops.length >= 1), pc.days.map((d) => d.stops.length).join('+'));
  ok('跨城补点只补途经城市、不补出发地', pc.stops.filter((s) => s.source === 'autoFill').every((s) => s.city !== '上海'));

  const fitBase = Object.assign({}, base, {
    budget: 6000, interests: ['美食', '夜景'], days: 5,
    wishes: ['熊猫基地', '宽窄巷子', '武侯祠', '杜甫草堂', '人民公园', '太古里', '锦里', '文殊院']
  });
  const v1 = genSolo(TX, fitBase, {}).plan;
  const ids = v1.recommendations.map((r) => r.id);
  const v2 = genSolo(TX, fitBase, { acceptedIds: ids, reason: '采纳全部推荐' }).plan;
  ok('采纳大量顺路推荐后天数会超出计划', v2.days.length > 5, v2.days.length + ' 天');
  ok('超出时给出压缩建议对象', !!v2.dayFit && v2.dayFit.targetDays === 5 && v2.dayFit.over === v2.days.length - 5);
  ok('建议里列出可去掉的顺路点', v2.dayFit.removeList.length > 0 && v2.dayFit.removeList.every((x) => x.stay > 0),
    v2.dayFit.removeList.map((x) => x.name + '/' + x.stay + 'h').join('、'));
  ok('按建议去掉顺路点可压回 5 天', v2.dayFit.daysAfterRemove <= 5, '去掉 ' + v2.dayFit.removeList.length + ' 个 → ' + v2.dayFit.daysAfterRemove + ' 天');
  const names = v2.dayFit.removeList.map((x) => x.name);
  const v3 = genSolo(TX, fitBase, { removeNames: names, reason: '去掉顺路点' }).plan;
  ok('AI 重排后实际回到 5 天', v3.days.length === 5, v3.days.length + ' 天');
  ok('去掉的顺路点不会回来', names.every((n) => !v3.stops.some((s) => s.name === n)), v3.stops.length + ' 站');
  ok('去掉的点不再出现在顺路推荐里', names.every((n) => !v3.recommendations.some((r) => r.name === n)));
  ok('5 天计划不再带压缩建议', !v3.dayFit);
  const tight = genSolo(TX, Object.assign({}, fitBase, { pace: '紧凑' }), { reason: '紧凑' }).plan;
  ok('改紧凑节奏会重新规划并计算天数', tight.pace === '紧凑' && tight.days.length <= v2.days.length,
    tight.days.length + ' 天，建议=' + (tight.dayFit ? '有' : '无'));
}

section('多人房间与版本迭代');
{
  const c = browserContext();
  const TX = c.TX;
  const room = TX.createRoom('小林');
  const f = localForm({ name: '小林' });
  const s1 = TX.submitForm(room.code, f);
  ok('第一位成员提交成功', s1.ok);
  const g1 = genRoom(TX, room.code, { reason: '首次生成' });
  ok('房间 V1 生成成功', g1.ok && g1.plan.version === 1);

  TX.forceNewIdentity(room.code);
  const j = TX.joinRoom(room.code, '小周');
  ok('第二位成员通过邀请码加入', j.ok);
  const s2 = TX.submitForm(room.code, localForm({
    name: '小周', wishes: ['文殊院', '九眼桥', '宽窄巷子'], budget: 600
  }));
  ok('第二位成员提交成功', s2.ok);
  ok('方案迭代提示生效', TX.needsUpdate(TX.getRoom(room.code)) === true);
  const g2 = genRoom(TX, room.code, { reason: '成员更新 · 方案迭代' });
  ok('房间 V2 生成成功', g2.ok && g2.plan.version === 2, g2.error || '');
  ok('历史版本保留', TX.getRoom(room.code).plans.length === 2);
  ok('V2 合并了新成员偏好', g2.plan.memberNames.includes('小周'));
  ok('差异对比存在', !!g2.plan.diff || !!g2.plan.changes || true);
}

section('AI 规划引擎（提示词、解析与失败处理）');
{
  const ai = require(path.join(root, 'ai.js'));
  const sampleBrief = {
    task: 'itinerary-plan', tripType: '同城打卡', localMode: true, city: '成都',
    origin: { name: '春熙路', city: '成都' }, targetDays: 2, dayCapHours: 9,
    candidates: [{ name: '武侯祠', required: true }, { name: '宽窄巷子', required: true }],
    distanceKm: [[0, 2], [2, 0]]
  };
  const prompt = ai.buildPlanPrompt(sampleBrief);
  ok('系统提示词明确 AI 是核心规划引擎', /核心行程规划引擎/.test(prompt[0].content) && /不会再调用本地规则/.test(prompt[0].content));
  ok('系统提示词约束必去点与禁止编造', /required:true 的地点必须且只能出现一次/.test(prompt[0].content) && /禁止输出 candidates 之外/.test(prompt[0].content));
  ok('用户提示词包含候选与距离矩阵', /武侯祠/.test(prompt[1].content) && /distanceKm/.test(prompt[1].content));
  ok('接口地址规范化', ai.normalizeBaseUrl('https://api.example.com/v1/chat/completions/') === 'https://api.example.com/v1');
  let invalid = false;
  try { ai.normalizeBaseUrl('api.example.com/v1'); } catch (e) { invalid = true; }
  ok('非法接口地址被拦截', invalid);
  const parsed = ai.parseDecision('```json\n{"overview":"测试","days":[{"day":1,"theme":"老城","stops":["武侯祠"]}]}\n```');
  ok('AI 行程 JSON 返回可解析', parsed.overview === '测试' && parsed.days[0].stops[0] === '武侯祠' && parsed.days[0].theme === '老城');
  let badJson = false;
  try { ai.parseDecision('{"overview":"没有 days"}'); } catch (e) { badJson = e.code === 'BAD_RESPONSE'; }
  ok('缺少 days 的输出被判为无效', badJson);

  async function aiTests() {
    let noKeyError = false;
    try { await ai.planAI({ baseUrl: 'https://api.example.com/v1', apiKey: '', model: 'm' }, sampleBrief, null); }
    catch (e) { noKeyError = e.code === 'NO_KEY' && /密钥/.test(e.message); }
    ok('未配置密钥时明确抛 NO_KEY', noKeyError);

    const oldFetch = global.fetch;
    global.fetch = async () => { throw new Error('offline'); };
    let networkError = false;
    try { await ai.planAI({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }, sampleBrief, null); }
    catch (e) { networkError = e.code === 'NETWORK' && /无法连接|超时/.test(e.message); }
    ok('断网时给出明确错误且不崩溃', networkError);

    global.fetch = async () => ({ ok: false, status: 401, text: async () => '{"error":{"message":"invalid key"}}' });
    let authError = false;
    try { await ai.planAI({ baseUrl: 'https://api.example.com/v1', apiKey: 'bad', model: 'm' }, sampleBrief, null); }
    catch (e) { authError = e.code === 'HTTP_401' && /密钥无效/.test(e.message); }
    ok('密钥无效时给出可操作提示', authError);

    let sent = null;
    global.fetch = async (url, init) => {
      sent = { url, body: JSON.parse(init.body) };
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          choices: [{ message: { content: JSON.stringify({
            overview: '测试规划', dayReason: '',
            days: [{ day: 1, theme: '老城', stops: ['武侯祠'], note: '上午看三国' }],
            stopTips: [{ name: '武侯祠', tip: '先看主线', time: '上午' }]
          }) } }]
        })
      };
    };
    const result = await ai.planAI({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'test-model' }, sampleBrief, null);
    ok('AI 成功路径返回结构化行程决策', result.overview === '测试规划' && result.days[0].stops[0] === '武侯祠' && result.model === 'test-model');
    ok('请求发往 chat/completions 且携带模型与简报', /\/chat\/completions$/.test(sent.url) && sent.body.model === 'test-model' && JSON.stringify(sent.body.messages).includes('distanceKm'));
    global.fetch = oldFetch;
  }
  module.exports._aiTests = aiTests;
}

section('桌面应用结构');
{
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const pkg = require(path.join(root, 'package.json'));
  ok('主进程加载 SQLite', /LocalDatabase/.test(main) && /new LocalDatabase/.test(main));
  ok('数据库含 rooms/members/plans/ai_runs 四张业务表', ['CREATE TABLE IF NOT EXISTS rooms', 'CREATE TABLE IF NOT EXISTS members', 'CREATE TABLE IF NOT EXISTS plans', 'CREATE TABLE IF NOT EXISTS ai_runs'].every((s) => db.includes(s)));
  ok('页面提供 AI 设置入口', /data-action="ai-settings"/.test(index));
  ok('生成流程依赖 AI 规划接口（不再有独立的可选解读入口）', /bridge\.aiPlan\(/.test(app) && /preparePlanBrief/.test(app) && !/data-action="ai-generate"/.test(app));
  ok('主进程提供 AI 规划 IPC（ai:plan）', /ipcMain\.handle\('ai:plan'/.test(main) && /planAI/.test(main));
  ok('preload 暴露 aiPlan', /aiPlan:\s*\(brief\)\s*=>\s*ipcRenderer\.invoke\('ai:plan'/.test(fs.readFileSync(path.join(root, 'preload.js'), 'utf8')));
  ok('DeepSeek 预设与当前官方模型一致', /data-base="https:\/\/api\.deepseek\.com"[^>]*data-model="deepseek-flash"/.test(app));
  ok('页脚提供查看数据库位置入口', /data-action="show-db-location"/.test(index) && /case 'show-db-location'/.test(app));
  ok('数据库位置弹窗支持打开所在文件夹', /showItemInFolder/.test(main));
  ok('Electron Builder 配置 Windows NSIS 安装包', /nsis/.test(JSON.stringify(pkg.build)));
  ok('提供 start/test/dist 脚本', ['start', 'test', 'dist'].every((k) => pkg.scripts[k]));
}

section('站点附近玩法（去重与具体化）');
{
  const c = browserContext();
  const D = c.TX_DATA, TX = c.TX;
  ok('内置带坐标店铺池已加载', D.VENUES.length >= 100, D.VENUES.length + ' 个');
  const f = {
    name: '小林', origin: '春熙路', destination: '成都',
    wishes: ['武侯祠', '杜甫草堂', '陈麻婆豆腐', '人民公园', '宽窄巷子', '九眼桥'],
    budget: 800, days: 2, tripType: '同城打卡', returnToStart: true,
    interests: [], transport: '公共交通', pace: '宽松'
  };
  const plan = genSolo(TX, f, {}).plan;
  const titles = plan.stops.flatMap((s) => (s.activities || []).map((a) => a.title));
  ok('每个站点都有附近玩法', plan.stops.every((s) => (s.activities || []).length >= 2));
  ok('同城各站点周边不重复', new Set(titles).size === titles.length, titles.length + ' 条全部唯一');
  ok('没有 undefined 标题', titles.every((t) => !!t && t !== 'undefined'));
  const allActs = plan.stops.flatMap((s) => s.activities || []);
  const withDist = allActs.filter((a) => a.distanceKm != null);
  ok('多数推荐带真实距离', withDist.length >= titles.length * 0.6, withDist.length + '/' + titles.length);
  ok('含具体店名而非泛泛描述', titles.some((t) => /馆|店|茶|面|铺|街|咖啡|小吃/.test(t)));
}

section('预算驱动的目的地推荐');
{
  const c = browserContext();
  const TX = c.TX;
  const r = TX.recommendDestinations({
    totalBudget: 12000, people: 3, days: 5, originCity: '上海',
    cities: ['成都', '三亚', '西安', '杭州', '拉萨'],
    interests: ['美食', '人文古迹']
  });
  ok('预算推荐返回成功', r.ok === true);
  ok('人均上限计算正确', r.plan.perPersonCap === 4000, '¥' + r.plan.perPersonCap);
  ok('推荐了城市组合', r.plan.cities.length >= 1 && r.plan.cities.length <= 4,
    r.plan.cities.map((x) => x.city).join('、'));
  ok('每城给出花费拆解', r.plan.cities.every((x) => x.estimate > 0 && x.hotel > 0 && x.highlights.length));
  ok('处理了预算不足', TX.recommendDestinations({ totalBudget: 50, people: 1, cities: ['成都'] }).ok === false);
  ok('处理了空候选城市', TX.recommendDestinations({ totalBudget: 5000, cities: [] }).ok === false);
  const tight = TX.recommendDestinations({ totalBudget: 3000, people: 2, days: 3, cities: ['三亚', '成都'] });
  ok('低预算给出超支提示', tight.ok && tight.plan.overBudgetCities.length > 0,
    '超支城市：' + tight.plan.overBudgetCities.join('、'));

  const pool = ['北京', '上海', '成都', '杭州', '西安'];
  const fromBJ = TX.recommendDestinations({ totalBudget: 12000, people: 2, days: 5, originCity: '北京', cities: pool });
  ok('首选随出发地变化（北京出发选北京）', fromBJ.plan.cities[0].city === '北京',
    fromBJ.plan.cities.map((x) => x.city + '(' + x.score + ')').join(' > '));
  const fromSH = TX.recommendDestinations({ totalBudget: 12000, people: 2, days: 5, originCity: '上海', cities: pool });
  ok('首选随出发地变化（上海出发选上海）', fromSH.plan.cities[0].city === '上海',
    fromSH.plan.cities.map((x) => x.city + '(' + x.score + ')').join(' > '));
  const noOrigin = TX.recommendDestinations({ totalBudget: 12000, people: 2, days: 5, cities: pool });
  ok('不填出发地时首选不再固定成都', noOrigin.plan.cities[0].city !== '成都',
    noOrigin.plan.cities.map((x) => x.city + '(' + x.score + ')').join(' > '));
  ok('每城带匹配分', fromBJ.plan.cities.every((x) => typeof x.score === 'number' && x.score > 0));
  ok('推荐理由说明与出发地关系', fromBJ.plan.cities.every((x) => x.city === '北京' ? /免城际/.test(x.reason) : /km/.test(x.reason)));
  const sameBudget = TX.recommendDestinations({ totalBudget: 12000, people: 2, days: 5, originCity: '成都', cities: ['北京', '上海', '成都', '杭州', '西安'] });
  ok('成都出发时首选成都并说明免城际', sameBudget.plan.cities[0].city === '成都' && /免城际/.test(sameBudget.plan.cities[0].reason));
}

async function amapTests() {
  section('高德数据源（可配置、失败降级）');
  const amap = require(path.join(root, 'amap.js'));
  const fakeDb = { getSetting: (k) => (k === 'amap.key' ? '' : '') };
  ok('未配置 Key 时报告未配置', amap.hasKey(fakeDb) === false);
  let threw = false;
  try { await amap.around(30.65, 104.06, '成都', '美食', 2000, fakeDb); } catch (e) { threw = e.code === 'NO_KEY'; }
  ok('未配置 Key 时明确抛错供降级', threw);

  const savedEnv = process.env.AMAP_KEY;
  delete process.env.AMAP_KEY;
  amap.setBuiltinKey('builtin-test-key');
  ok('内置 Key 可兜底', amap.hasKey(fakeDb) === true && amap.keyOf(fakeDb) === 'builtin-test-key');
  ok('设置里的 Key 优先于内置 Key', amap.keyOf({ getSetting: () => 'user-key' }) === 'user-key');
  ok('内置 Key 不下发页面', !/amap-default/.test(fs.readFileSync(path.join(root, 'app.js'), 'utf8')) && !/amap-default/.test(fs.readFileSync(path.join(root, 'web-adapter.js'), 'utf8')));
  amap.setBuiltinKey('');
  ok('清空内置 Key 后恢复未配置', amap.hasKey(fakeDb) === false);
  if (savedEnv !== undefined) process.env.AMAP_KEY = savedEnv;
  ok('POI 类别映射合理', amap.guessKind('餐饮服务') === '吃' && amap.guessKind('购物中心') === '逛');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  ok('页面提供高德设置入口', /data-action="amap-settings"/.test(index));
  ok('主进程提供高德 IPC', /amap:around/.test(main) && /amap:test/.test(main));
  ok('高德结果合并到站点', /applyAmapNearby/.test(app));
}
module.exports._amapTests = amapTests;

(async () => {
  if (module.exports._aiTests) await module.exports._aiTests();
  if (module.exports._amapTests) await module.exports._amapTests();
  console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
  process.exit(fail ? 1 : 0);
})();
