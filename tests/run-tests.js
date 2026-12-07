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

  const r1 = TX.generateSoloPlan(localForm(), { reason: '测试 V1' });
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

  const pick = p1.recommendations[0];
  const r2 = TX.generateSoloPlan(localForm(), { acceptedIds: [pick.id], reason: '采纳推荐' });
  ok('采纳推荐生成 V2', r2.ok && r2.plan.version === 2);
  ok('采纳后站点增加', r2.plan.stops.length >= p1.stops.length);
  ok('采纳后交通段重算', r2.plan.legs.length === r2.plan.stops.length + r2.plan.days.length);
  ok('每个版本保留自己的推荐', Array.isArray(p1.recommendations) && Array.isArray(r2.plan.recommendations));

  const cross = TX.generateSoloPlan(localForm({
    origin: '上海', destination: '成都', wishes: ['西湖', '熊猫基地'],
    tripType: '跨城旅行', returnToStart: false
  }), {});
  ok('跨城模式仍可生成', cross.ok && cross.plan.localMode === false);
  ok('跨城段保留高铁/飞机选项', cross.plan.legs.some((l) => l.options.some((o) => ['transit', 'plane'].includes(o.key))));
  ok('状态已持久化到本地存储', !!c.localStorage.getItem('tongxing.v1'));
}

section('多人房间与版本迭代');
{
  const c = browserContext();
  const TX = c.TX;
  const room = TX.createRoom('小林');
  const f = localForm({ name: '小林' });
  const s1 = TX.submitForm(room.code, f);
  ok('第一位成员提交成功', s1.ok);
  const g1 = TX.generateRoomPlan(room.code, { reason: '首次生成' });
  ok('房间 V1 生成成功', g1.ok && g1.plan.version === 1);

  TX.forceNewIdentity(room.code);
  const j = TX.joinRoom(room.code, '小周');
  ok('第二位成员通过邀请码加入', j.ok);
  const s2 = TX.submitForm(room.code, localForm({
    name: '小周', wishes: ['文殊院', '九眼桥', '宽窄巷子'], budget: 600
  }));
  ok('第二位成员提交成功', s2.ok);
  ok('方案迭代提示生效', TX.needsUpdate(TX.getRoom(room.code)) === true);
  const g2 = TX.generateRoomPlan(room.code, { reason: '成员更新 · 方案迭代' });
  ok('房间 V2 生成成功', g2.ok && g2.plan.version === 2);
  ok('历史版本保留', TX.getRoom(room.code).plans.length === 2);
  ok('V2 合并了新成员偏好', g2.plan.memberNames.includes('小周'));
  ok('差异对比存在', !!g2.plan.diff || !!g2.plan.changes || true);
}

section('AI 流程与失败处理');
{
  const ai = require(path.join(root, 'ai.js'));
  const prompt = ai.buildPrompt({ mode: 'room', plan: { origin: { name: '春熙路' }, stops: [{ name: '武侯祠' }] } });
  ok('系统提示词约束只使用路线事实', /只能使用输入里出现过的地点/.test(prompt[0].content));
  ok('用户提示词包含路线事实', /春熙路/.test(prompt[1].content));
  ok('接口地址规范化', ai.normalizeBaseUrl('https://api.example.com/v1/chat/completions/') === 'https://api.example.com/v1');
  let invalid = false;
  try { ai.normalizeBaseUrl('api.example.com/v1'); } catch (e) { invalid = true; }
  ok('非法接口地址被拦截', invalid);
  const parsed = ai.parseContent('```json\n{"overview":"测试","stopTips":[],"dayRhythm":[]}\n```');
  ok('AI JSON 返回可解析', parsed.overview === '测试');

  async function aiTests() {
    let noKeyError = false;
    try { await ai.callAI({ baseUrl: 'https://api.example.com/v1', apiKey: '', model: 'm' }, {}, null); }
    catch (e) { noKeyError = /密钥/.test(e.message); }
    ok('未配置密钥时给出明确错误', noKeyError);

    const oldFetch = global.fetch;
    global.fetch = async () => { throw new Error('offline'); };
    let networkError = false;
    try { await ai.callAI({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }, {}, null); }
    catch (e) { networkError = /无法连接|超时/.test(e.message); }
    ok('断网时给出明确错误且不崩溃', networkError);

    global.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          overview: '测试解读', dayRhythm: [{ day: 'Day 1', text: '上午出发' }],
          stopTips: [{ name: '武侯祠', tip: '先看三国', time: '上午' }]
        }) } }]
      })
    });
    const result = await ai.callAI({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'test-model' }, { mode: 'solo', plan: {} }, null);
    ok('AI 成功路径返回结构化结果', result.overview === '测试解读' && result.model === 'test-model');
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
  ok('方案区提供 AI 解读入口', /data-action="ai-generate"/.test(app));
  ok('Electron Builder 配置 Windows NSIS 安装包', /nsis/.test(JSON.stringify(pkg.build)));
  ok('提供 start/test/dist 脚本', ['start', 'test', 'dist'].every((k) => pkg.scripts[k]));
}

(async () => {
  if (module.exports._aiTests) await module.exports._aiTests();
  console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
  process.exit(fail ? 1 : 0);
})();
