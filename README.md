# 同行 · 旅行路线规划桌面应用

可安装的 Windows 桌面应用，支持同城多点打卡环线、跨城旅行、多人邀请码协作、顺路推荐、方案版本迭代、本地 SQLite 持久化和 AI 行程解读。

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

当前 40 项测试覆盖路线算法、多人迭代、AI 成功/失败路径与桌面结构检查。

## 打包

```bash
npm run dist
```

安装包输出到 `dist/`，目标为 Windows x64 NSIS。

## AI 配置

打开应用后点击顶部「AI 设置」，填写 OpenAI 兼容服务的 Base URL、模型与 API 密钥。密钥由 Electron 主进程加密写入本地 SQLite，不随房间快照或导出文本传播。

## 数据位置

应用会在用户目录创建 `tongxing.sqlite`，包含 `app_state`、`settings`、`rooms`、`members`、`plans`、`ai_runs` 六张表。

## 文档

- `作品说明文档.docx`：课程作品说明文档
- `AI使用说明.md`：AI 使用与人工判断说明
- `选题与设计一页纸.md`：设计提纲
- `迭代记录.md`：四轮迭代记录
- `演示视频脚本.md`：3 分钟演示录制脚本
- `提交前自检表.md`：提交前逐项核对
- `需求文档.md`：产品需求与规则演进
