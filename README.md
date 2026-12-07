# 同行 · 旅行路线规划桌面应用

可安装的 Windows 桌面应用，支持两种出行场景：**按预算挑目的地**（还没想好去哪）与**已定城市的顺路游玩**（想去的点很多）。包含同城环线、跨城路线、多人邀请码协作、顺路推荐、每站附近具体店铺、方案版本迭代、本地 SQLite 持久化、可配置高德数据源和 AI 行程解读。

## 开发运行

```bash
npm install
npm start
```

如果当前终端设置了 `ELECTRON_RUN_AS_NODE=1`，需先取消该变量，否则 Electron 会按 Node 模式启动。

## 测试

```bash
npm test
```

当前 59 项测试覆盖路线算法、多人迭代、站点周边去重、预算推荐、高德降级、AI 成功/失败路径与桌面结构检查。

## 打包

```bash
npm run dist
```

安装包输出到 `dist/`，目标为 Windows x64 NSIS。

## AI 配置

打开应用后点击顶部「AI 设置」，填写 OpenAI 兼容服务的 Base URL、模型与 API 密钥。密钥由 Electron 主进程加密写入本地 SQLite，不随房间快照或导出文本传播。

## 高德地图数据（可选）

点击顶部「高德设置」，填入高德开放平台申请的 **Web 服务 Key**（免费，个人有日调用额度）。配置后，每个站点会自动补充附近 1–2 公里的真实店铺、饭馆和小店，并标注「高德」来源与星级。Key 由主进程加密保存在本机 SQLite，不会下发到页面或发给同伴。

不填 Key 也能完整使用：应用内置 110 个带真实坐标的店铺/体验，离线照样给每个站点推荐不同的附近内容。请求失败、限流或断网时自动降级到内置数据，不影响路线生成。

命令行预置 Key（调试或装机后免手填）：

```bash
env -u ELECTRON_RUN_AS_NODE AMAP_KEY=<你的Key> npx electron tools/set-amap-key.js
```

脚本会先连一次高德验证 Key，再分别写入开发态（`AppData\Roaming\tongxing-travel-planner`）与安装态（`AppData\Roaming\同行旅行路线规划`）两个用户数据目录，并回读校验。原因：`safeStorage` 的加密密钥跟着用户数据目录走，必须在 app ready 之前切换目录，且一个进程只能处理一个目录。

## 数据位置

应用会在用户目录创建 `tongxing.sqlite`，包含 `app_state`、`settings`、`rooms`、`members`、`plans`、`ai_runs` 六张表。

## 文档

- `作品说明文档.docx`：课程作品说明文档
- `AI使用说明.md`：AI 使用与人工判断说明
- `选题与设计一页纸.md`：设计提纲
- `迭代记录.md`：六轮迭代记录
- `演示视频脚本.md`：3 分钟演示录制脚本
- `提交前自检表.md`：提交前逐项核对
- `需求文档.md`：产品需求与规则演进
