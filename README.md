# 同行 · 旅行路线规划

[![CI](https://github.com/1x-xy/tongxing-travel-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/1x-xy/tongxing-travel-planner/actions/workflows/ci.yml)

一个**可安装的 Windows 桌面应用**，帮你把「想去的一堆地方」排成一条少绕路的游玩路线：同城多点打卡或跨城串联，每段给出地铁/公交/骑行/打车的具体走法，每一站给出附近真实存在的店铺与饭馆。

它不是网页，也不是聊天套壳：**AI 是核心路线规划引擎**——去哪些候选点、先后顺序、每天怎么分、每天怎么玩都由 AI 决定；程序按坐标核算每段交通与费用、校验 AI 行程并保存到 SQLite。**没有可用的 AI 就无法生成路线**（不会用本地规则偷偷替代，也不会崩溃）。

![路线方案](screenshots/03-route-plan.png)

## 两种使用场景

| 场景 | 你要输入什么 | 应用给你什么 |
|---|---|---|
| **还没想好去哪** | 总预算、人数、天数、几个候选城市 | 按人均上限推荐城市组合，给出每城花费拆解与超支原因，一键带入生成完整路线 |
| **城市定了，想去的地方很多** | 出发地、城市、想去的地点清单 | AI 在候选地点中决定去哪些点、先去哪、每天怎么分，并写出每站玩法；程序按坐标核算每段交通、预算，并补充顺路推荐 |
| **和朋友一起规划** | 各自填自己的偏好 | 建房间拿 6 位邀请码，先到者先生成方案，后来者提交后迭代出 V2、V3，可回看版本差异 |

## 核心能力

- **AI 路线规划（核心）**：把候选地点、约束与距离矩阵交给 AI，由模型决定去哪些点、先后顺序与每天怎么分；程序用「必去点全覆盖 / 不得编造候选外地点 / 每天时长上限 / 排得下不得加天数」等规则严格校验，校验失败带原因自动重试一次
- **分段交通**：每段给步行 / 骑行 / 地铁几号线 / 公交几路 / 打车的时长与费用估算
- **站点周边**：按每个站点的真实坐标搜 1–2 公里内的店铺，带精确到米的距离与高德星级，不同站点内容不重复
- **AI 规划与解读**：每天的站点安排、主题节奏、每站玩法与预算/推荐建议都来自同一次 AI 规划，随方案版本写入 SQLite；AI 不可用时展示错误卡片与配置引导，不产生新方案
- **版本迭代**：每次重新生成都是新版本，可对比新增站点、花费变化
- **本地持久化**：房间、成员、方案版本、AI 调用记录都落在本机 SQLite

## 下载安装

前往 [Releases](https://github.com/1x-xy/tongxing-travel-planner/releases/latest) 下载 `Tongxing-Travel-Planner-1.0.8-Setup.exe`（安装后在开始菜单与桌面显示为「同行旅行路线规划」），双击安装即可。目标平台为 Windows x64，安装包未做代码签名，首次运行如出现 SmartScreen 提示请选择「更多信息 → 仍要运行」。

数据开箱即用：应用内置了高德数据源与 269 个地点、110 家带坐标的店铺，无需配置。但**生成路线必须配置 AI 密钥**：打开顶部「AI 设置」→ 点「DeepSeek」预设（自动填 `https://api.deepseek.com` 与 `deepseek-flash`）→ 粘贴你自己的密钥 → 测试连接 → 保存。不配密钥时点生成会弹窗说明并显示错误卡片，不会生成方案，也不会用本地规则替代。

## 网页版（免安装）

同一个前端也能直接跑在浏览器里，打开即用，不需要安装任何东西：

**在线地址（固定链接，随版本更新覆盖同一站点）：** https://tongxing-travel-72387.app.workbuddy.host/?sharecode=KKUYXJDIWS

```bash
npm run build:web        # 把前端打包到 web/
npx serve web            # 或任意静态服务器
```

> 更新线上网页版：改完前端后执行 `npm run build:web`，再把 `web/` 目录重新发布一次即可，链接不变、内容覆盖为最新版本。

网页版的差异只有两处，核心规划逻辑与桌面版完全共用同一份代码：

| | 桌面版 | 网页版 |
|---|---|---|
| 数据存放 | 本机 SQLite（`appState` / `rooms` / `plans` 等六张表） | 浏览器 `localStorage`，不上传任何服务器 |
| 高德 / AI 调用 | 主进程发起，密钥不下发页面 | 浏览器直连（高德返回 `Access-Control-Allow-Origin: *`），密钥存本地 |

因此网页版的多人房间在**同一浏览器的多个标签页**之间实时同步；换浏览器或换设备看不到原有数据，跨设备请用「导出房间快照」文件。AI 规划要求你填写的接口允许网页跨域调用，否则请用桌面版。

## 快速开始（开发）

```bash
npm install
npm start
```

> 如果你的终端设置了 `ELECTRON_RUN_AS_NODE=1`，Electron 会被当成纯 Node 启动。先执行 `env -u ELECTRON_RUN_AS_NODE npm start`，否则会出现「启动后立刻静默退出」。

```bash
npm test     # 112 项规划校验 / 接口 / 结构测试
npm run dist # 打包 Windows x64 NSIS 安装程序到 dist/
```

## 配置

### 高德地图数据

应用默认带一个内置的高德 Web 服务 Key，开箱即可拉取真实店铺。优先级：

```
「高德设置」里填的 Key  >  环境变量 AMAP_KEY  >  amap-default.js 内置值
```

内置值只存在于主进程，页面永远拿不到明文；请求全部由主进程发出，前端只拿结果。想换成自己的 Key：打开「高德设置」填写并保存即可覆盖；留空保存则继续使用内置 Key。

> ⚠️ 内置 Key 写在 `amap-default.js` 里，打包成 `app.asar` 后仍可被解包提取。这个仓库是公开仓库，Key 因而可见。个人开发者账号的周边搜索额度约 100 次/日、且有 QPS 限制，被他人大量调用会耗尽配额。如遇额度异常，去 [高德控制台](https://console.amap.com/dev/key/app) 重置 Key 并同步修改 `amap-default.js`；也可以把 `amap-default.js` 的 `key` 留空，改为使用者自己填写。

命令行预置 Key（免手填）：

```bash
env -u ELECTRON_RUN_AS_NODE AMAP_KEY=<你的Key> npx electron tools/set-amap-key.js
```

脚本会先连一次高德验证 Key，再分别写入开发态（`AppData\Roaming\tongxing-travel-planner`）与安装态（`AppData\Roaming\同行旅行路线规划`）两个用户数据目录，并回读校验。

### AI 服务

顶部「AI 设置」填 OpenAI 兼容接口的 Base URL、模型名和 API 密钥（预设：DeepSeek / 通义千问 / 智谱 GLM / OpenAI）。密钥由主进程用 `safeStorage` 加密后写入本地 SQLite，不下发页面、不随方案导出传播。

**AI 是生成路线的必需项**：流程为「表单 → `core.preparePlanBrief` 生成候选与距离矩阵简报 → 主进程 `ai:plan` 调模型输出分天行程 → `core.validateAIDecision` 校验 → 核算交通/费用/推荐并写入新版本」。未配置密钥、密钥失效、断网、限流或 AI 输出未通过校验（自动重试 1 次后仍失败）时，界面展示错误卡片与「重试 / 去填 AI 密钥」按钮，不生成新方案；已填写的表单与历史方案保留。

## 架构

```
渲染进程 (index.html / app.js / core.js / data.js / styles.css)
        │  只做 UI 与纯函数算法，无 Node 权限
        ▼  contextBridge (preload.js)
主进程   (main.js)
        ├─ db.js       SQLite（sql.js），6 张表
        ├─ ai.js       AI 规划引擎：构造规划提示词、调用 chat completions、解析分天行程与错误归一
        ├─ amap.js     高德 Web 服务：周边搜索 / 地理编码 / 路径规划
        └─ amap-default.js  可选的内置 Key

规划与核算 core.js：收集规划输入、生成候选池与距离矩阵简报、校验 AI 决策（必去点 / 候选边界 /
每天上限 / 天数）、按 AI 顺序核算分段交通与预算、顺路推荐、站点周边店铺挑选、按预算推荐城市
```

**数据库（6 张表）**：`app_state`（完整应用快照）、`settings`（加密的 AI/高德密钥）、`rooms`、`members`、`plans`（方案版本）、`ai_runs`（AI 调用记录）。

**安全边界**：`contextIsolation` 开启、`nodeIntegration` 关闭，页面拿不到 fs / sqlite / 密钥；地图展示走腾讯地图密钥代理，前端不含地图密钥。

## 目录结构

```
main.js / preload.js        主进程与安全桥
db.js / ai.js / amap.js     SQLite、AI、高德
core.js                     路线算法（纯函数，可被测试直接引用）
data.js                     内置城市/地点/店铺数据
app.js / index.html / styles.css   界面
tests/run-tests.js          自动化测试
tools/                      截图、Key 预置、高德实机校验脚本
screenshots/                界面截图
```

## 发布流程

打一个与 `package.json` 版本号一致的、`v` 开头的 tag，GitHub Actions 会自动跑测试、打包安装程序并发布到 Release：

```bash
git tag v1.0.8
git push origin v1.0.8
```

## 数据与隐私

- 房间、成员、方案、AI 调用记录只存本机 `AppData\Roaming\同行旅行路线规划\tongxing.sqlite`
- 密钥（AI / 高德）用系统级 `safeStorage` 加密后入库，不写明文、不进仓库、不出现在导出的行程文本里
- 只有高德周边搜索与 AI 规划会把必要参数（坐标、候选地点、距离矩阵、天数与节奏约束）发给对应 AI 服务，其余全部本地完成

## 文档

- `作品说明文档.docx`：课程作品说明（十板块）
- `需求文档.md`：产品需求与规则演进
- `迭代记录.md`：多轮迭代记录（含问题定位与修复）
- `AI使用说明.md`：AI 做了什么、人工判断了什么
- `选题与设计一页纸.md`：设计提纲
- `演示视频脚本.md`：3 分钟演示录制脚本
- `提交前自检表.md`：提交前逐项核对

## License

[MIT](LICENSE)
