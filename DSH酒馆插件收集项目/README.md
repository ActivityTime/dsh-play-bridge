# DSH Tavern 插件收集

> 面向 [dsh-tavern](https://github.com/flizzywine/dsh-tavern)（DeepSeek Harness 酒馆）的插件项目索引。
> 由自动化流程通过 GitHub 公开接口生成，仅供导航参考；**收录不等于推荐或背书**。

## 概览

- 收录项目：**155 个**（官方专属插件清单收录 **40 个**，检出插件接口特征的 **26 个**，可标注能力维度的 **41 个**）
- 数据来源：GitHub 公开接口实时快照 + 官方 Wiki《插件》枢纽页及其子页（《DSH Tavern 专属插件清单》《插件开发指南》《运行模型与数据生命周期》《常见用法》《接口与示例索引》《发布、更新与兼容》《安装酒馆插件》）
- 检索口径：**双通道** —— ①仓库检索（名称/简介/主题同时命中 DSH 系与酒馆系关键词）；②代码特征检索（`dsh-tavern-plugin`、`ctx.tavern`、`ctx.tavern.capabilities`、`tavernUi`、`__ModuleLoader__`、`registerTextMarker`、`tavernUi.callHost`、`onTurnSettled`、`reply-committed`、`mvuSettlementProvider`、`settlementTool`、`turnSection`、`worldbookSource`、`worldbookStrategy`、`registerGameModeView`、`readTurnData`、`saveTurnData`、`savePluginData`、`saveGameData`、`readGameData`、`getGameSettings`、`listTurnData`、`publishState`、`watchState`、`historyPolicy`、`versionSignal`、`compactionPolicy`、`dshcard` 等 34 个插件接口特征串）
- 收录范围：仅公开仓库；同名镜像、fork 与二次分发项目可能重复出现
- 生成时间：2027-01-01 01:51（北京时间）

| 分类 | 数量 |
| ---- | ---- |
| 合集·素材与索引导航 | 8 |
| 完整酒馆实现与衍生分支 | 25 |
| 人物卡·工作台与卡内插件 | 21 |
| 生图·视觉·皮肤与桌宠 | 17 |
| 界面·交互与对话管理 | 10 |
| 语音与朗读 | 2 |
| 游戏·玩法与剧情 | 13 |
| 写作·文风与叙事 | 14 |
| 角色卡·世界书·记忆与预设 | 14 |
| 桥接·兼容与数据接驳 | 4 |
| 工具与增强 | 26 |

---

## 插件技术特征（识别依据）

特征来自官方 Wiki《插件》枢纽页及其子页与仓库内 `tavern-plugin/references/plugin-api*.md`，可用于判断一个仓库是否为 DSH Tavern 专属插件。官方接口新增能力一律以 `ctx.tavern.capabilities` 探测，不凭版本号猜测。

### 包与入口

| 位置 | 特征 | 说明 |
| ---- | ---- | ---- |
| `package.json` | `name` / `version` | 必须为非空字符串；建议命名 `dsh-tavern-xxx`，缺版本会在发送前失败 |
| `package.json` | `exports: { ".": "./index.mjs", "./client": "./client.js" }` | 宿主侧入口必需；仅做界面也要放一个空的 `index.mjs` |
| `package.json` | `dsh.client.platform = "web"`、`dsh.client.inject = ["dsh-tavern-plugin"]` | 浏览器侧声明；无 `client.js` 时整体省略 `dsh` 字段 |
| `index.mjs` | `export const name`、`export const inject = ['tavern']`、`export function apply(ctx)` | 宿主侧入口，用 `ctx.tavern.*` 调用接口 |
| `client.js` | `window.__ModuleLoader__.load({ id, factory })`，`inject: ['tavernUi']` | 浏览器侧固定写法；`id` 必须与 `package.json` 的 `name` 一致 |
| 作用域 | 宿主 API 与浏览器 API 分别计数，分别声明版本 | 不能只比较一个总版本号 |

### 运行位置与服务注入

| 位置 | 服务 | 适合负责 |
| ---- | ---- | ---- |
| 宿主 Node | `ctx.tavern`，以及按需注入的 DSH 服务 | 读写数据、模型与外部服务调用、后台任务 |
| 浏览器 | `ctx.tavernUi`、DSH 提供的 React | 渲染、玩家交互、订阅状态、调用宿主处理器 |

- 用 `ctx.tavern.method()` 形式调用而非解构，调用对象参与插件身份识别；注册类接口随卸载撤销，自定义连接、计时器与订阅也要清理。
- 接口版本：宿主 `apiVersion` = 8；浏览器 `tavernUi.apiVersion` = 13。

### 事件时刻与数据分层

| 类别 | 接口 | 行为 |
| ---- | ---- | ---- |
| 轮次回调 | `onTurnSettled`（`reply-committed`、`turn-settled`、`task-finished` 为不同时刻） | 消费已完成的一轮；开场白不触发；`task-finished` 不代表已写入存档 |
| 提示词与结算 | `promptSection` / `turnSection` / `settlementSection` / `settlementTool` | 添加类接口；替换类失败自动退回官方做法 |
| 记忆与状态快照 | `saveTurnData` / `readTurnData` | 跟剧情回退，读当前剧情线有效版本 |
| 本局数据 | `saveGameData` / `readGameData` | 不因普通正文回退而改变 |
| 跨局数据 | `savePluginData` / `readPluginData` | 独立于某一局，更新插件目录后仍保留 |
| 本局选项 | `gameSettings` / `getGameSettings` | 宿主提供配置界面并按局保存 |
| 界面临时状态 | `publishState` / `watchState` | 只在内存，不能用于重启恢复 |
| 密钥 | DSH `credentials` | 使用凭据服务，不写进插件目录 |
| 版本条件 | `turn` 与 `textVersion`、`versionSignal` | 重新生成/编辑后旧结果不写到新正文 |

### 能力探测与常用接口

| 类别 | 特征串 | 说明 |
| ---- | ---- | ---- |
| 能力探测 | `galleryProvider` / `pricingProvider` / `imageModels` / `imageLibrary` / `gameMode` / `gameModeHandoff` / `decisionJudge` / `workbenchTask` / `workbenchModeTab` / `worldbookStrategy` / `worldbookStaticSelection` / `worldbookStrategyControl` | 通过 `ctx.tavern.capabilities` 探测可选能力 |
| 常用接口 | `onTurnSettled` / `promptSection` / `turnSection` / `settlementSection` / `settlementTool` / `worldbookSource` / `worldbookEntries` / `worldbookStrategy` / `mvuSettlementProvider` / `replyRewriter` / `registerGameModeView` / `runTask` / `editTurn` / `savePluginData` / `saveGameData` / `readGameData` / `getGameSettings` / `listTurnData` / `publishState` / `watchState` / `historyPolicy` / `compactionPolicy` | 添加类接口居多；替换类接口失败时自动退回官方做法 |
| 世界书召回 | `worldbookSource` / `worldbookEntries` / `worldbookStrategy` | 补充世界书资料，或整体替换静态世界书的自动注入 |
| 独立玩法 | `gameMode` 与专属视图 `registerGameModeView` / `gameModeHandoff` | 整页游戏、多个角色与独立规则，不与普通故事正文轮次混用 |

### 交付物与安装

| 交付物 | 形态 | 说明 |
| ---- | ---- | ---- |
| 普通插件 | 独立仓库或 ZIP（`package.json` + 宿主入口 + 可选浏览器入口） | 用户安装后无需 `npm install` 或构建，依赖应预先打包 |
| 卡内插件 | 人物卡 `.dshcard` 的 `plugins/<文件夹>/`，在卡的 `dsh.json` 登记 | 只在所属人物卡的局里生效，随卡导入启用、随卡删除 |
| 皮肤 | 单个 `.css` 文件（变量 + 类名覆盖） | 不写代码，只换外观 |

| 安装与更新 | 说明 |
| ---- | ---- |
| 安装入口 | 设置 → 酒馆插件 → 粘贴 GitHub 地址 / 上传 ZIP |
| 取版顺序 | 有 Release 时安装最新 Release，否则安装默认分支 |
| 更新生效 | 更新替换插件目录，宿主代码需重启 DSH，刷新页面只更新浏览器侧 |
| 停用与备份 | 「停用」保留文件与设置；「删除」把文件夹移入 `plugin-backups` 备份目录 |
| 安装目录 | `~/.dsh/profile-data/tavern/data/plugins/`（设 `DSH_HOME` 时为 `$DSH_HOME/profile-data/tavern/data/plugins/`）；一个插件一个文件夹 |
| 注册方式 | Tavern 配置 `~/.dsh/profiles/tavern/cordis.patch.yml`，条目前缀 `tavern-user-plugin-`，由 Tavern 自动维护 |

## 合集·素材与索引导航

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [chen731215-dev/dsh-tavern-v2](https://github.com/chen731215-dev/dsh-tavern-v2) | [ARCHIVED] v2 已封档，仅保留历史；后续维护三合一 v3：https://github.com/chen731215-dev/dsh-tavern-v3 | - | 29 | JavaScript | 2026-12-01 | 归档 |
| [clarag0d/DSHTavernCharaPack](https://github.com/clarag0d/DSHTavernCharaPack) | A multi-character Tavern Roleplay Collection. Includes V2 Character Cards, World Info, and Presets optimized f… | 文档标注 | 18 | JSON | 2026-11-11 |  |
| [the-beating-light-of-the-nail/awesome-dsh-tavern](https://github.com/the-beating-light-of-the-nail/awesome-dsh-tavern) | 🍺 DeepSeek Harness (dsh) 酒馆与角色扮演插件精选 — 把酒馆搬进 agent ／ Curated tavern & roleplay plugins for dsh | - | 8 | - | 2026-11-26 |  |
| [chen731215-dev/dsh-muv-engine](https://github.com/chen731215-dev/dsh-muv-engine) | [MERGED INTO dsh-tavern v3] 已整合进三合一插件 dsh-tavern v3：https://github.com/chen731215-dev/dsh-tavern-v3 | - | 2 | JavaScript | 2026-11-22 | 归档 |
| [gluztm/dsh-chief-hub](https://github.com/gluztm/dsh-chief-hub) | Official community DIY workshop hub for dsh-chief: themes, prompts, pet packs, tavern packs & extension regist… | - | 2 | JavaScript | 2026-12-28 |  |
| [chen731215-dev/dsh-muv-table](https://github.com/chen731215-dev/dsh-muv-table) | [MERGED INTO dsh-tavern v3] 已整合进三合一插件 dsh-tavern v3：https://github.com/chen731215-dev/dsh-tavern-v3 | - | 1 | JavaScript | 2026-10-22 | 归档 |
| [1015677515/holo-tavern-assets](https://github.com/1015677515/holo-tavern-assets) | 《赫萝的黄昏酒馆》素材包 — 由 dsh-theme-holo 插件按需下载 | - | 0 | - | 2026-11-13 |  |
| [wanwamT/Ash-Workshop](https://github.com/wanwamT/Ash-Workshop) | Ash 的个人作品与前端修改归档：安装包、对应源码及恢复说明；各项目保留原许可 | 标准清单、宿主接口、能力探测、浏览器界面 | 0 | JavaScript | 2026-11-19 | 检出 dsh 清单特征 |

## 完整酒馆实现与衍生分支

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [a86582751/dsh-nexttavern](https://github.com/a86582751/dsh-nexttavern) | DeepSeek Harness 长篇角色扮演agent（DSH酒馆插件）：SillyTavern 角色卡导入、行动选项卡、分支对话管理、长篇记忆、关键词与语义混合检索、交互式角色卡创作、世界书、多角色 Agent 集群… | 浏览器界面 | 278 | JavaScript | 2026-12-31 |  |
| [Amakurai/dsh-liketavern](https://github.com/Amakurai/dsh-liketavern) | A DeepSeek Harness (dsh) plugin — turns dsh web into a SillyTavern-style roleplay frontend: character cards, p… | 宿主接口、浏览器界面、文档标注 | 238 | TypeScript | 2026-12-28 | 检出 ctx.tavern 接口 |
| [chen731215-dev/dsh-tavern](https://github.com/chen731215-dev/dsh-tavern) | [ARCHIVED] Migrated to dsh-tavern-v2 with PolyForm-Noncommercial-Copyleft-1.0.0 license | - | 39 | JavaScript | 2026-08-27 | 归档 |
| [Player-MINEPIG/dsh-tavern](https://github.com/Player-MINEPIG/dsh-tavern) | 以 DSH 原生会话与执行机制为权威的酒馆兼容插件，提供前后端 API，支持自由组合酒馆能力与 DSH 原生功能。 ／ A SillyTavern compatibility plugin that keeps DSH … | 浏览器界面、历史策略、文档标注 | 34 | JavaScript | 2026-12-28 | 检出插件接口 |
| [XCNXNXNX/dsh-portable-tavern](https://github.com/XCNXNXNX/dsh-portable-tavern) | DeepSeek Harness 的「便携酒馆」插件：RPG 式 SillyTavern V2/V3 角色卡生成器 + 酒馆角色扮演聊天。支持世界书、角色卡 JSON/PNG 导入导出、面板主题与本地音乐。独立插件，仅依… | 浏览器界面 | 25 | TypeScript | 2026-10-03 |  |
| [chen731215-dev/dsh-tavern-v3](https://github.com/chen731215-dev/dsh-tavern-v3) | DeepSeek Harness Tavern 三合一插件 v3：角色卡 / 世界书 / 写作预设 / 人设 / MUV-ERA 变量表 / 记忆总结（整合原 dsh-muv-engine 与 dsh-muv-table… | 宿主接口、浏览器界面、文档标注 | 16 | JavaScript | 2026-12-17 | 检出 ctx.tavern 接口 |
| [makenwjz/dsh-novel-tavern](https://github.com/makenwjz/dsh-novel-tavern) | Novel writing & SillyTavern-compatible multi-agent workspace extension for DeepSeek Harness, featuring WeChat-… | - | 8 | TypeScript | 2026-12-09 |  |
| [tk553521/dsh-tavern](https://github.com/tk553521/dsh-tavern) | DSH 酒馆：SillyTavern 风格角色扮演插件（人物卡 / 世界书 / 预设 / 多 agent） | 宿主接口、浏览器界面、文档标注 | 5 | TypeScript | 2026-12-24 | 检出 ctx.tavern 接口 |
| [LanceLRQ/dsh-aha-tavern](https://github.com/LanceLRQ/dsh-aha-tavern) | DSH 酒馆插件，支持角色扮演单聊、群聊，把聊天写成小说；支持配置 ComfyUI 画图，台词语音合成。/ Aha Tavern: DSH Tavern Plugin, supporting roleplay singl… | - | 3 | TypeScript | 2026-10-17 |  |
| [victorygod/dsh-tavern-fengyue](https://github.com/victorygod/dsh-tavern-fengyue) | 活用工具的酒馆agent，支持ST卡、FY卡直接导入，直接在叙事中调用自定义tool call，告别掉面板、瞎执行逻辑等问题，让模型专注于讲故事 | - | 2 | JavaScript | 2026-11-01 |  |
| [0x18d/dsh-tavern-v2](https://github.com/0x18d/dsh-tavern-v2) | DeepSeek Harness Tavern Plugin - character card roleplay, worldbook management, preset switching, dark theme, … | - | 1 | - | 2026-09-12 |  |
| [JshGao/dsh-tavern-server](https://github.com/JshGao/dsh-tavern-server) | macOS 菜单栏启动器：一键在后台运行 dsh-tavern（DeepSeek Harness 文字游戏 Agent）服务 | - | 1 | Swift | 2026-09-17 |  |
| [kiska666888/dsh-tavern-lite](https://github.com/kiska666888/dsh-tavern-lite) | DSH 酒馆 Lite：角色人设 + SillyTavern 预设载入（分条目实时开关），只做系统提示词 | - | 1 | JavaScript | 2026-11-28 |  |
| [leonardwwq/dsh-tavern](https://github.com/leonardwwq/dsh-tavern) | An AI-powered interactive storytelling engine with persistent NPCs, evolving relationships, and a living world… | - | 1 | JavaScript | 2026-11-02 |  |
| [2380557712/dsh-tavern](https://github.com/2380557712/dsh-tavern) | Tavern-style roleplay suite for DeepSeek Harness | - | 0 | TypeScript | 2026-08-15 |  |
| [PawNzZi/hdsh-tavern](https://github.com/PawNzZi/hdsh-tavern) | HDSH酒馆插件，安装后可在HDSH中使用酒馆功能，支持角色语音回复、生成图片。在App中配置阿里百炼密钥即可，酒馆数据都存放在DSH宿主机内。官网：https://hdsh.lingyikz.cn/ HDSH 下载（H… | - | 0 | JavaScript | 2026-11-15 |  |
| [SereinLeaves/dsh-tavern-public](https://github.com/SereinLeaves/dsh-tavern-public) | Unofficial modifications of tk553521/dsh-tavern 0.1.0; original MIT attribution retained. General code and syn… | - | 0 | JavaScript | 2026-11-18 |  |
| [Stocking6869/dshm-tavern](https://github.com/Stocking6869/dshm-tavern) | （未填简介） | - | 0 | - | 2026-11-23 |  |
| [ZhenyaPav/dsh-deep-tavern](https://github.com/ZhenyaPav/dsh-deep-tavern) | （未填简介） | 浏览器界面 | 0 | TypeScript | 2026-11-09 |  |
| [frankfurtlin/dsh-tavern](https://github.com/frankfurtlin/dsh-tavern) | ARCHIVED (2026-12-04): character-card chat app for DeepSeek Harness. No longer maintained — kept read-only for… | - | 0 | JavaScript | 2026-12-04 | 归档 |
| [fuyiyi1982/dsh-tavern](https://github.com/fuyiyi1982/dsh-tavern) | DeepSeek Harness native roleplay tavern plugin: dual Director/Direct modes, multi-skin right-sidebar reader, i… | 浏览器界面、文档标注 | 0 | TypeScript | 2026-12-07 |  |
| [itdogwowo/dsh-tavern](https://github.com/itdogwowo/dsh-tavern) | （未填简介） | - | 0 | JavaScript | 2026-12-28 |  |
| [lurenyi4/dsh-tavern](https://github.com/lurenyi4/dsh-tavern) | dsh-tavern | - | 0 | JavaScript | 2026-10-05 |  |
| [rappa850/dsh-tavern](https://github.com/rappa850/dsh-tavern) | （未填简介） | - | 0 | - | 2026-09-15 |  |
| [xllibj-cmd/dsh-tavern](https://github.com/xllibj-cmd/dsh-tavern) | （未填简介） | - | 0 | JavaScript | 2026-12-14 |  |

## 人物卡·工作台与卡内插件

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [huajiao1998/dsh-tavern-sqlite-v2](https://github.com/huajiao1998/dsh-tavern-sqlite-v2) | SQLite 会话存储接管插件：将聊天、会话事件与 MVU 历史改用 SQLite 增量管理，优化长对话读写与尾部回退 | - | 13 | JavaScript | 2026-10-21 | 官方清单 |
| [weixinlll/dshcard-pokemon](https://github.com/weixinlll/dshcard-pokemon) | DSH Tavern 角色卡：宝可梦火红叶绿关都篇 · MVU、本地对战、剧情与伙伴羁绊 | 标准清单、浏览器界面、正文渲染、结算接管 | 7 | JavaScript | 2026-12-24 | 检出 dsh 清单特征 |
| [JulyWhisky0/dsh-mmd-sandbox](https://github.com/JulyWhisky0/dsh-mmd-sandbox) | MMD（魅魔岛）沙盒角色卡开发工作台与通用 MCP 服务 — 零第三方运行时依赖，原生支持 通用 MCP 客户端（Claude Desktop / Cursor / Windsurf 等）、Antigravity（反重力… | 世界书策略 | 6 | JavaScript | 2026-12-26 |  |
| [XGUIMAX/dsh-tavern-card-updater](https://github.com/XGUIMAX/dsh-tavern-card-updater) | 人物卡更新器：监控作者发布页，一键检测人物卡新版、比对差异并合并更新 | - | 5 | JavaScript | 2026-10-30 | 官方清单 |
| [flizzywine/dshcard-linwei](https://github.com/flizzywine/dshcard-linwei) | 林微 · 一间屋子（DSH Tavern 角色卡） | 标准清单、宿主接口、浏览器界面、独立玩法 | 5 | JavaScript | 2026-12-20 | 检出 dsh 清单特征 |
| [XGUIMAX/dsh-tavern-wrongbook](https://github.com/XGUIMAX/dsh-tavern-wrongbook) | 错题库：按人物卡分类记录调试中踩过的坑，调试时先查本卡、再跨卡检索 | - | 4 | JavaScript | 2026-11-04 | 官方清单 |
| [weixinlll/dshcard-genshin](https://github.com/weixinlll/dshcard-genshin) | 《提瓦特漫游》DSH Tavern 同人角色卡插件源码。含长篇剧情、伙伴同行、仙灵探索与牌桌挑战。角色卡在 Releases 下载。 | 标准清单、宿主接口、浏览器界面、结算接管 | 4 | JavaScript | 2026-12-24 | 检出 dsh 清单特征 |
| [wanrenhuifu/NovelNovel](https://github.com/wanrenhuifu/NovelNovel) | DeepSeek Harness 小说写作插件：独立写作工作台，支持酒馆式对话创作、章节精修与大纲自动写书，兼容 SillyTavern 角色卡、世界书与预设，自带记忆表防吃书，所有内容存为本地文件。 | 浏览器界面 | 3 | TypeScript | 2026-12-28 |  |
| [swp-z/dsh-tavern-mvupanel](https://github.com/swp-z/dsh-tavern-mvupanel) | 人物卡 MVU 极速转换插件：支持批量 0-Token 毫秒级转换人物卡并注入固定状态面板 | - | 2 | JavaScript | 2026-10-17 | 官方清单 |
| [flizzywine/dsh-card-jinyong2](https://github.com/flizzywine/dsh-card-jinyong2) | 《金庸群侠传2》DSH Tavern 程序型人物卡（极简版：序幕救母 + 衡阳田伯光风波 + 刘府金盆洗手） | - | 1 | JavaScript | 2026-12-31 |  |
| [flizzywine/dshcard-newport-2038-engine](https://github.com/flizzywine/dshcard-newport-2038-engine) | 2038 新港城（程序引擎版）DSH Tavern 全屏角色卡 — 可扩展上下文设计与程序世界模拟器样板 | - | 1 | JavaScript | 2026-12-05 |  |
| [molia1911/flyleaf-workbench](https://github.com/molia1911/flyleaf-workbench) | 扉页 / Flyleaf：运行在 DSH-Tavern 内的卡片开局与运行工作台，负责卡片解析、Program Model、不可变 Release、Opening、Session 与受控 Runtime。 | - | 1 | JavaScript | 2026-12-16 |  |
| [weixinlll/dshcard-tianming](https://github.com/weixinlll/dshcard-tianming) | 《天命·山河》DSH Tavern 水墨皇帝模拟程序卡。绍兴、万历、崇祯与自定王朝均可自由治国，逐周临朝、按月结算，史事与季议随年月呈奏。 | - | 1 | JavaScript | 2026-12-28 |  |
| [Chey473/dsh-tavern-card-diff](https://github.com/Chey473/dsh-tavern-card-diff) | 改卡历史与差异对比：记录人物卡每次改动，支持版本对比与按字段选择性恢复 | - | 0 | JavaScript | 2026-12-20 | 官方清单 |
| [edz017/dsh-tavern-mvu-test](https://github.com/edz017/dsh-tavern-mvu-test) | 给酒馆(dsh-tavern)的 MVU 人物卡做变量层自动测试。纯 Node，不需要浏览器。 | - | 0 | JavaScript | 2026-11-26 |  |
| [gaogzs/tavern-image-people-library](https://github.com/gaogzs/tavern-image-people-library) | DSH Tavern Skill: 自动把角色外观写进生图插件人物库（判断谁值得入库、走工作台 API 落盘） | - | 0 | JavaScript | 2026-12-19 |  |
| [molia1911/dsh-tavern-ux-improve](https://github.com/molia1911/dsh-tavern-ux-improve) | DSH-Tavern 右侧工作台前端体验改进文档与交互复现记录 | 标准清单、浏览器界面、正文渲染、独立玩法 | 0 | JavaScript | 2026-12-20 | 检出 dsh 清单特征 |
| [sadwen/dsh-tavern-import](https://github.com/sadwen/dsh-tavern-import) | 侧栏一键导入：粘贴链接或选择本地文件，直接导入人物卡、世界书、预设、正则包与剧本素材 | - | 0 | JavaScript | 2026-11-14 | 官方清单 |
| [win10ogod/dsh-tavern-room](https://github.com/win10ogod/dsh-tavern-room) | DSH Tavern engine, character workbench, JavaScript/iframe and MVU runtime as one DSH plugin | - | 0 | JavaScript | 2026-11-12 |  |
| [XuanFunni/dsh-tavern-workbench-tasks](https://github.com/XuanFunni/dsh-tavern-workbench-tasks) | 自定义工作台起始任务：在设置页自由新增卡片工作台起始入口，定制开场预填、上下文继承、系统段与工具范围 | - | - | - |  | 官方清单 |
| [huajiao1998/dsh-tavern-sqlite-v1](https://github.com/huajiao1998/dsh-tavern-sqlite-v1) | SQLite 会话存储接管插件：将聊天、会话事件与 MVU 历史改用 SQLite 增量管理，优化长对话读写与尾部回退 | - | - | - |  | 官方清单 |

## 生图·视觉·皮肤与桌宠

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [WZZNNE/DSH-CyberWorkStation](https://github.com/WZZNNE/DSH-CyberWorkStation) | DSH CyberWorkStation — one-click DeepSeek Harness (dsh) bundle: cyberpunk desktop launcher, SillyTavern-grade … | 标准清单 | 26 | TypeScript | 2026-09-16 |  |
| [weixinlll/dsh-tavern-image](https://github.com/weixinlll/dsh-tavern-image) | 剧情自动配图插件，支持 ComfyUI、NovelAI、Gemini 等多种生图服务与人物库（*已内嵌到本体，独立仓库停留在 v3.0.0*） | - | 23 | JavaScript | 2026-12-24 | 官方清单、已内置 |
| [LiweiDonVee/dsh-tavern-renderer](https://github.com/LiweiDonVee/dsh-tavern-renderer) | Independent DSH message renderer with sanitized HTML/CSS, macros and eight immersive document templates. | - | 2 | JavaScript | 2026-11-09 |  |
| [XuanFunni/dsh-tavern-gen](https://github.com/XuanFunni/dsh-tavern-gen) | 卡片工作台交互式生图插件：先与 Agent 商量画风与提示词，确认后再调用生图渠道出图 | - | 2 | JavaScript | 2026-11-03 | 官方清单 |
| [DrifterJD/ZITI](https://github.com/DrifterJD/ZITI) | 只服务于Dsh Tavern的字体修改插件 | - | 1 | JavaScript | 2026-10-19 |  |
| [SilverLark257/dsh-tavern-adventure-medal](https://github.com/SilverLark257/dsh-tavern-adventure-medal) | 冒险奖牌生成器：读取角色卡与存档轮数，生成可保存的 1080×1440 战绩奖牌（*本体游玩成就插件基于此演进*） | - | 1 | JavaScript | 2026-11-22 | 官方清单 |
| [araragiritsu/dsh-tavern-image-dock](https://github.com/araragiritsu/dsh-tavern-image-dock) | 侧栏生图面板：将当前局插图固定在右侧栏常驻展示，支持历史缩略图切换、补画与一键导出 PNG | - | 1 | JavaScript | 2026-10-27 | 官方清单 |
| [bigmalove/dsh-tavern-desktop-pet](https://github.com/bigmalove/dsh-tavern-desktop-pet) | Live2D 桌宠插件：悬浮展示 Live2D 模型，跟着正文吐槽、按情绪换表情，可接入 Tavern 配音渠道 | - | 1 | TypeScript | 2026-11-24 | 官方清单 |
| [shutong-queyue/dsh-tavern-visual-image](https://github.com/shutong-queyue/dsh-tavern-visual-image) | 视觉生图：读正文挑镜头写提示词，调 ComfyUI / NovelAI / OpenAI Images / Gemini 出图并插回剧情，含「关于与更新」页。 | - | 1 | JavaScript | 2026-12-31 |  |
| [shutong-queyue/dsh-tavern-visual-novel](https://github.com/shutong-queyue/dsh-tavern-visual-novel) | 视觉小说：把 Tavern 正文区换成视觉小说横幅（立绘、背景、配乐、逐句翻页、CG），自带素材库与「关于与更新」页。 | - | 1 | JavaScript | 2026-12-31 |  |
| [ActivityTime/dsh-bubble-quote-ink](https://github.com/ActivityTime/dsh-bubble-quote-ink) | DSH-Tavern 对话气泡台词着色插件：仅「」内台词跟随角色色，括号动作保持原色。纯客户端 CSS 变量覆盖 + DOM 后处理，不改运行时。 | - | 0 | JavaScript | 2026-12-08 |  |
| [SilverLark257/DSHT-Skin-Engine](https://github.com/SilverLark257/DSHT-Skin-Engine) | 皮肤引擎（`dsh-tavern-skin-engine`）：token 变量层、分区/组件/字体定制与完整主题包导入导出，与内置皮肤共存 | - | 0 | JavaScript | 2026-11-03 | 官方清单 |
| [Tavern-Kit/dsh-tavern-kit](https://github.com/Tavern-Kit/dsh-tavern-kit) | Design for RP players using DeepSeek Harness | - | 0 | TypeScript | 2026-11-23 |  |
| [Yuee98/dsh-arbiter](https://github.com/Yuee98/dsh-arbiter) | Permission rules and automated review for DSH; TypeScript project scaffold and design documentation. | 结算接管 | 0 | TypeScript | 2026-12-31 | 检出插件接口 |
| [kataomoi0322/visualize_dsh_tavern_wiki](https://github.com/kataomoi0322/visualize_dsh_tavern_wiki) | （未填简介） | 结算接管、世界书策略、文档标注 | 0 | JavaScript | 2026-11-30 | 检出插件接口 |
| [mengsk3/dsh-tavern-docker](https://github.com/mengsk3/dsh-tavern-docker) | dsh-tavern Docker image for NAS | - | 0 | JavaScript | 2026-12-28 |  |
| [PatrickSink/dsh-tavern-image-runninghub](https://github.com/PatrickSink/dsh-tavern-image-runninghub) | `dsh-tavern-image` 的社区分支，额外适配 RunningHub 等扩展能力 | - | - | - |  | 官方清单 |

## 界面·交互与对话管理

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [Arktis-Jaeger/dsh-tavern-mode](https://github.com/Arktis-Jaeger/dsh-tavern-mode) | DeepSeek Harness 的「酒馆模式」Agent 预设 + 对话级自定义 System Prompt 插件 | - | 2 | JavaScript | 2026-10-13 |  |
| [crrvx/dsh-tavern-page-switch](https://github.com/crrvx/dsh-tavern-page-switch) | 左侧栏页面切换：在酒馆与 DSH 原生左栏视图之间一键切换，保持对话与右侧面板不变 | - | 2 | JavaScript | 2026-12-28 | 官方清单 |
| [swp-z/dsh-tavern-card-grid](https://github.com/swp-z/dsh-tavern-card-grid) | 人物卡宫格视图插件：2–6 列可调高密度宫格展示人物卡库与选卡窗口（*本体已吸收精简版宫格视图*） | - | 2 | JavaScript | 2026-10-17 | 官方清单 |
| [ActivityTime/dsh-play-bridge](https://github.com/ActivityTime/dsh-play-bridge) | DSH Tavern 陪玩控制桥：外部 AI 把文字填进输入框（默认只填不发），并自带外部 agent 接入 Skill | 标准清单、宿主接口、能力探测、浏览器界面 | 1 | JavaScript | 2026-12-30 | 检出 dsh 清单特征 |
| [DrifterJD/dsh-tavern-shortcut](https://github.com/DrifterJD/dsh-tavern-shortcut) | Windows 桌面快捷方式插件：生成独立酒馆桌面图标，将酒馆与 DSH 工作页分离为两个窗口 | - | 1 | JavaScript | 2026-10-19 | 官方清单 |
| [Lindemellis/dsh-tavern-extras](https://github.com/Lindemellis/dsh-tavern-extras) | 附加功能包：支持「编辑上一条发言」一键回退重发，以及带子 Agent 审阅的长篇写作模式 | - | 0 | JavaScript | 2026-10-07 | 官方清单 |
| [NianPrime/dsh-tavern-message-actions](https://github.com/NianPrime/dsh-tavern-message-actions) | 消息操作插件：提供复制、历史正文编辑、分支、删除与按轮回退功能 | - | 0 | JavaScript | 2026-10-09 | 官方清单 |
| [bigmalove/dsh-tavern-worldbook-panel](https://github.com/bigmalove/dsh-tavern-worldbook-panel) | 加强版世界书面板：提供换书、开关条目、大窗编辑、查找替换、常用条目、文件夹分类与移动端标签页 | - | 0 | JavaScript | 2026-11-16 | 官方清单 |
| [clanso/dsh-tavern-chat-search](https://github.com/clanso/dsh-tavern-chat-search) | 搜对话：在右侧栏按关键词或自然语言情节描述搜索长对话，点击结果跳转并高亮原句 | - | 0 | JavaScript | 2026-12-25 | 官方清单 |
| [ActivityTime/dsh-bubble-lite](https://github.com/ActivityTime/dsh-bubble-lite) | 独立对话气泡渲染插件：不依赖舞台角色表，按 `【名字】（动作）〈译文〉「台词」` 格式渲染气泡，支持头像、稳定配色与复用酒馆配音后台 | - | - | - |  | 官方清单 |

## 语音与朗读

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [shutong-queyue/dsh-tavern-voice](https://github.com/shutong-queyue/dsh-tavern-voice) | 酒馆配音：给 Tavern 加一个配音渠道（本地 audio.cpp / OpenAI 兼容接口），角色逐句朗读，可单独使用。 | - | 1 | JavaScript | 2026-12-31 |  |
| [Venompool888/dsh-plugin-voice-alert](https://github.com/Venompool888/dsh-plugin-voice-alert) | Voice alerts for DeepSeek Harness (DSH): speaks up when a session needs your approval or a verification code. … | 界面状态 | 0 | JavaScript | 2026-11-15 | 检出插件接口 |

## 游戏·玩法与剧情

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [jerryzmtz/dsh-tavern-galgame](https://github.com/jerryzmtz/dsh-tavern-galgame) | DSH Tavern Galgame | - | 8 | JavaScript | 2026-12-29 |  |
| [weixinlll/dsh-tavern-game](https://github.com/weixinlll/dsh-tavern-game) | 回合制战斗插件：从当前剧情与 MVU 整理队伍、技能与补给，全屏回合制战斗结算并回填续写 | - | 5 | JavaScript | 2026-12-24 | 官方清单 |
| [WhichWitchWin/character-archives](https://github.com/WhichWitchWin/character-archives) | 人物档案馆：让 NPC 记住各自知道与不知道的信息，避免角色串知 | - | 4 | JavaScript | 2026-11-22 | 官方清单 |
| [ufo5106/dsh-tavern-group-dm](https://github.com/ufo5106/dsh-tavern-group-dm) | DSH Tavern v3.6+ Group DM plugin: main agent as DM + isolated persistent character-card subagents (epistemic i… | - | 3 | JavaScript | 2026-12-20 |  |
| [Roivasu/dsh-ruby-runtime](https://github.com/Roivasu/dsh-ruby-runtime) | RUBY 卡周期分析执行器：按卡内 `RubyAnalyzer` 契约在后台自动排期执行分析并将结果回注到下一轮，不改卡、不写世界书 | - | 1 | JavaScript | 2026-12-12 | 官方清单 |
| [bigmalove/dsh-tavern-fate-dice](https://github.com/bigmalove/dsh-tavern-fate-dice) | 命运之骰 2.0：真随机动态行动检定、角色能力推演、移动端动画，与叙事阻尼器双向联动（*已内置于本体*，见[三个叙事插件](三个叙事插件：命运之骰、叙事阻尼器、剧情罗盘)） | - | 1 | JavaScript | 2026-11-17 | 官方清单、已内置 |
| [dearacknowl/dsh-tavern-knock-knock](https://github.com/dearacknowl/dsh-tavern-knock-knock) | 敲敲门（长局后续提醒）：记录约定、托办与来信，到时间提醒正文触发后续事件 | 标准清单、宿主接口、浏览器界面、世界书策略 | 1 | JavaScript | 2026-10-18 | 官方清单、检出 dsh 清单特征 |
| [ActivityTime/dsh-tavern-auto-mode](https://github.com/ActivityTime/dsh-tavern-auto-mode) | DSH-Tavern 全自动模式插件：移植 SillyTavern 群聊 Auto Mode 的自动推进（默认 5 秒间隔、打字即停、连续轮数上限） | - | 0 | JavaScript | 2026-12-23 |  |
| [ActivityTime/dsh-tavern-cards](https://github.com/ActivityTime/dsh-tavern-cards) | 《Fate Zero》第四次圣杯战争 GM 卡 | 文档标注 | 0 | - | 2026-12-19 |  |
| [ActivityTime/narrative-anchor](https://github.com/ActivityTime/narrative-anchor) | 叙事锚定与多维记忆管理插件（Narrative Anchor System）：大纲路线、当前状态与多级记忆树，适配 DSH Desktop 3.0 / Plugin API v2 | - | 0 | JavaScript | 2026-12-31 | 官方清单 |
| [Sophiacyl/dsh-tavern-lwb](https://github.com/Sophiacyl/dsh-tavern-lwb) | LWB Bridge（基于 LittleWhiteBox 小白X）：提供受限 State2、便携记忆包导入导出、手动总结候选与只读宏模板 | - | 0 | JavaScript | 2026-11-24 | 官方清单 |
| [bigmalove/dsh-tavern-plot-compass](https://github.com/bigmalove/dsh-tavern-plot-compass) | 剧情罗盘：今期 / 中期 / 长期多路线分支推演、盲盒防剧透、脑暴对话、自动节拍核对与分叉试玩（*已内置于本体*，见[三个叙事插件](三个叙事插件：命运之骰、叙事阻尼器、剧情罗盘)） | - | 0 | JavaScript | 2026-11-16 | 官方清单、已内置 |
| [yao00jun/dsh-tavern-narrative-anchor](https://github.com/yao00jun/dsh-tavern-narrative-anchor) | 叙事锚定与多维记忆管理插件（Narrative Anchor v2） | - | 0 | JavaScript | 2026-10-13 | 官方清单 |

## 写作·文风与叙事

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [loopx-project/loopx](https://github.com/loopx-project/loopx) | The control plane for 24/7 always-on agents. Turn long-horizon goals into verifiable results across Codex, Cla… | 轮次回调、结算接管 | 6919 | Python | 2026-12-31 | 检出插件接口 |
| [daha1216/dsh-adult-tension](https://github.com/daha1216/dsh-adult-tension) | DeepSeek 自带破甲 18+ 互动叙事：活人感 NPC（自主决策/拒绝迎合）、211个世界与上万素材、开局随心定制、世界自行运转、零漂移存档。 | - | 803 | Python | 2026-12-27 |  |
| [KKL08/dsh-plastic-memory](https://github.com/KKL08/dsh-plastic-memory) | 沉淀、检索与治理一体的记忆插件，为你的 DeepSeek Harness 赋予可塑性记忆: Memory plugin with built-in curation and governance for DeepSeek… | 轮次回调 | 36 | TypeScript | 2026-12-31 | 检出插件接口 |
| [609476965/dsh-LorebookMD](https://github.com/609476965/dsh-LorebookMD) | DSH lorebook-driven fiction writer plugin: import Tavern/SillyTavern character cards & world books, save local… | - | 23 | TypeScript | 2026-08-14 |  |
| [koabop/dsh-tavern-STcontext](https://github.com/koabop/dsh-tavern-STcontext) | 导入 SillyTavern 预设并以隔离上下文重新生成正文，保留美化前消息源文（*已部分内置*） | - | 8 | JavaScript | 2026-12-27 | 官方清单、已内置 |
| [ufo5106/dsh-tavern-autoproof](https://github.com/ufo5106/dsh-tavern-autoproof) | 澄文 AutoProof：自适应叙事精修与去 AI 味引擎，支持生成前多轮文风恒温、本地 0-Token 净化、并行精编与可回溯校审 | 标准清单、宿主接口、浏览器界面、数据持久化 | 8 | JavaScript | 2026-12-26 | 官方清单、检出 dsh 清单特征 |
| [flizzywine/dsh-tavern-white-glove](https://github.com/flizzywine/dsh-tavern-white-glove) | 白手套纯净写作插件：把世界书查询、变量读取与工具调用交给白手套 Agent，让前台模型专注生成正文（详见[白手套与游玩成就](白手套与游玩成就)） | - | 5 | JavaScript | 2026-12-14 | 官方清单 |
| [CXY1523/dsh-swipe](https://github.com/CXY1523/dsh-swipe) | dsh-swipe - Tavern-style swipe reroll plugin for DeepSeek Harness | - | 1 | JavaScript | 2026-09-12 |  |
| [bigmalove/dsh-tavern-rewrite](https://github.com/bigmalove/dsh-tavern-rewrite) | revnovel 润色：正文边写边润（或写完后整段润色），调用 revnovel OpenAI 兼容 API 改写并写入存档 | - | 1 | JavaScript | 2026-12-05 | 官方清单 |
| [shutong-queyue/dsh-tavern-context-lab](https://github.com/shutong-queyue/dsh-tavern-context-lab) | 上下文优化 0.5.1｜DSH Tavern 插件。核对实发输入、逐楼统计与六项可选优化。安装：设置 → DSH Tavern → 插件，粘贴本仓库地址或上传 ZIP，重启酒馆。首次使用请保留请求记录，在「优化管理」按需… | - | 1 | JavaScript | 2026-12-23 |  |
| [Lindemellis/dsh-tavern-preset-roles](https://github.com/Lindemellis/dsh-tavern-preset-roles) | 游玩时让 SillyTavern 预设条目按自身 `role`（system / user / assistant）发送，不再统一强制改写 | - | 0 | JavaScript | 2026-10-07 | 官方清单 |
| [bigmalove/dsh-tavern-paper-theater](https://github.com/bigmalove/dsh-tavern-paper-theater) | DSH Tavern 独立纸上剧场插件：在正文中以插画、14 款物理互动道具（含全套 78 张韦特塔罗）与排版组件呈现小说质感，全端通用。 | - | 0 | JavaScript | 2026-12-31 |  |
| [bigmalove/dsh-tavern-tool-trace-cleaner](https://github.com/bigmalove/dsh-tavern-tool-trace-cleaner) | 清理前台读变量、Skill、查世界书、召回历史在上下文与正文中的痕迹（*已内置于本体*） | - | 0 | JavaScript | 2026-11-28 | 官方清单、已内置 |
| [plokid/dsh-tavern-style-library](https://github.com/plokid/dsh-tavern-style-library) | 参考样文库：摘录喜欢的文章片段按笔调打标签，游玩时逐字注入样文，并可提炼风格卡 | - | 0 | JavaScript | 2026-11-18 | 官方清单 |

## 角色卡·世界书·记忆与预设

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [LiarMTTT/TavernWeave](https://github.com/LiarMTTT/TavernWeave) | Noncommercial Agent Skills for SillyTavern rolecard engineering. | 浏览器界面 | 287 | JavaScript | 2026-12-30 |  |
| [shenA2024/whale-persona](https://github.com/shenA2024/whale-persona) | 人设引擎 / DeepSeek Harness 插件：一份 config.json 管住 AI 的自称、称呼、立场、工作契约、思维链语言与长期记忆；出厂空白、装上不改变任何行为；记忆由 AI 提议、人工确认才生效（代码强… | 浏览器界面 | 16 | JavaScript | 2026-10-18 |  |
| [RiemannRe3/DSH-RolePlay](https://github.com/RiemannRe3/DSH-RolePlay) | DeepSeek Harness 的 Tavern 角色卡兼容与原生 Agent RolePlay 插件。 | - | 10 | TypeScript | 2026-08-30 |  |
| [SUNNYYUBER/DSH-Tavern-for-Android](https://github.com/SUNNYYUBER/DSH-Tavern-for-Android) | Android app that imports your SillyTavern data (cards / worldbooks / presets / chats). Early Alpha — may be un… | - | 6 | JavaScript | 2026-10-02 |  |
| [Star-Guest/dsh-plugin-tavern](https://github.com/Star-Guest/dsh-plugin-tavern) | 酒馆（SillyTavern 精简版）DSH 插件：角色卡解析管理员 card-analyst + 角色扮演讲述者 roleplay | - | 5 | JavaScript | 2026-08-22 |  |
| [xia-sc/dsh-cc-studio](https://github.com/xia-sc/dsh-cc-studio) | dsh-cc-studio · CCv3 角色卡工坊 从一句话点子到可导入 SillyTavern / Risu 的 chara_card_v3。专治「只有点子，世界观薄弱」。 | 浏览器界面 | 4 | JavaScript | 2026-12-30 |  |
| [aam452/dsh-worldbook](https://github.com/aam452/dsh-worldbook) | deepseek harness的世界书插件 | 世界书策略 | 2 | JavaScript | 2026-08-24 | 检出插件接口 |
| [3121455692atou-sudo/dsh-tavern-mode](https://github.com/3121455692atou-sudo/dsh-tavern-mode) | DSH 酒馆模式：角色卡、预设、独立角色记忆与共享头像 | - | 1 | JavaScript | 2026-09-14 |  |
| [644-L/share-tavern-card](https://github.com/644-L/share-tavern-card) | 《幻想乡浮生 · 夜樱长卷》｜DSH Tavern 东方 Project 中文生活冒险同人卡。20 个开场，附幻想乡万象录、旅图与长卷正文。 | 标准清单、浏览器界面 | 1 | CSS | 2026-12-24 | 检出 dsh 清单特征 |
| [tueyk/dsh-tavern-sandbox](https://github.com/tueyk/dsh-tavern-sandbox) | DSH Tavern 的记忆系统插件（暂定名：沙盒系统） | - | 1 | - | 2026-12-31 |  |
| [ActivityTime/dsh-session-prefix-supplement](https://github.com/ActivityTime/dsh-session-prefix-supplement) | DSH-Tavern (DSHT) 3.5.0 插件：会话级固定前缀补充——把世界书条目按会话多选，固定注入系统提示前缀（长期偏好的替代方案） | - | 0 | JavaScript | 2026-11-28 |  |
| [LYH123321/dsh-tavern-manager](https://github.com/LYH123321/dsh-tavern-manager) | SillyTavern 世界书与预设正则独立自导入与可视化管理套件（适配 dsh-Go 与移动端轻量网关） | - | 0 | Python | 2026-11-11 |  |
| [LingYuYue1/dsh-tavern-bridge](https://github.com/LingYuYue1/dsh-tavern-bridge) | 让 DeepSeek Harness 通过局域网操作酒馆（SillyTavern / TauriTavern）：读角色卡、读聊天、读世界书、生成、改卡改书。 | - | 0 | JavaScript | 2026-11-12 |  |
| [qingwusuan/dsh-tavern-persona](https://github.com/qingwusuan/dsh-tavern-persona) | DSH-Tavern 角色定制：把默认种子「艾琳」替换成 DeepSeek 助手拟人「深鲸」 | - | 0 | JavaScript | 2026-10-20 |  |

## 桥接·兼容与数据接驳

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [wuhehen176/ST-bridge](https://github.com/wuhehen176/ST-bridge) | DSH persistent Agent session bridge for Tavern plugins | - | 8 | JavaScript | 2026-12-25 |  |
| [xyf6696416/dsh-tavern-bridge](https://github.com/xyf6696416/dsh-tavern-bridge) | DeepSeek Harness 插件：把酒馆（SillyTavern）的 OpenAI 兼容请求转给 dsh agent。随 dsh 启停，自建固定端口，内置角色扮演预设与 humanize-prose 技能。含成人向… | - | 2 | JavaScript | 2026-11-13 |  |
| [cordis-tavern/ct-official-bundles](https://github.com/cordis-tavern/ct-official-bundles) | Cordis Tavern ／ Installation-owned lists of official dsh bundles (shipped profile templates, optional, on-dema… | - | 0 | TypeScript | 2026-12-21 |  |
| [mimangxiaoye/dsh-tavern-helper](https://github.com/mimangxiaoye/dsh-tavern-helper) | （未填简介） | - | 0 | JavaScript | 2026-12-15 |  |

## 工具与增强

| 项目 | 说明 | 能力特征 | ⭐ | 语言 | 最近推送 | 标记 |
| ---- | ---- | ---- | --: | ---- | -------- | ---- |
| [hewzhew/dsh-agent-rp](https://github.com/hewzhew/dsh-agent-rp) | SillyTavern migration and next-generation Agent RP for DSH | 世界书策略 | 217 | TypeScript | 2026-09-05 |  |
| [WestFox-AwA/dsh-wish-specializer](https://github.com/WestFox-AwA/dsh-wish-specializer) | 许愿特化器 · Wish Specializer — DSH 插件：让模型更出色地，不误解你的意思地，完成你的“愿望”。在短提示词+自带的Wish预设（PTC也可以）+重度的情况下，可以起到巨大的表现增益 | 历史策略 | 154 | JavaScript | 2026-12-01 | 检出插件接口 |
| [yejiming/dsh-museai-tavern](https://github.com/yejiming/dsh-museai-tavern) | MuseAI的DeepSeek Harness插件，可以将你的MuseAI角色放进DSH使用啦！ | 浏览器界面 | 31 | JavaScript | 2026-09-30 |  |
| [VO-Bogey/dsh-tavernweave](https://github.com/VO-Bogey/dsh-tavernweave) | TavernWeave 制卡系统的 DeepSeek Harness 原生前端插件 | - | 26 | JavaScript | 2026-09-03 |  |
| [yoke233/dsh-prime-agent](https://github.com/yoke233/dsh-prime-agent) | Prime Agent-inspired persistent RLM control plane for DeepSeek Harness Code Mode | 历史策略 | 7 | TypeScript | 2026-09-28 | 检出插件接口 |
| [ActivityTime/dsh-free-search-fork-for-dsht](https://github.com/ActivityTime/dsh-free-search-fork-for-dsht) | DSHT（DeepSeek Harness Tavern）适配版 · dsh-free-search 独立 fork：免费多引擎联网搜索插件，不再追踪上游 | - | 4 | JavaScript | 2026-12-21 |  |
| [aipaigyx/wan-tavern](https://github.com/aipaigyx/wan-tavern) | 玩 · 酒馆模式 — 为 deepseek-harness (DSH) 打造的角色扮演插件，让 AI 化身「老板娘」，在虚拟酒馆中与你互动、记住你、陪你聊天。 | - | 2 | JavaScript | 2026-08-20 |  |
| [deepforce/dsh-plugin-reloader](https://github.com/deepforce/dsh-plugin-reloader) | Hot-reload DeepSeek Harness plugins without restarting dsh web — auto-watch, /reload command, dependency-chang… | 界面状态 | 1 | TypeScript | 2026-10-08 | 检出插件接口 |
| [nanshan69/dsh-tavern-harmony](https://github.com/nanshan69/dsh-tavern-harmony) | DSH Tavern 的鸿蒙（DSHM）移植：贴链接安装、默认关闭、可随时开关 | - | 1 | JavaScript | 2026-10-26 |  |
| [niaonhu001/dsh-live-tavern-lite](https://github.com/niaonhu001/dsh-live-tavern-lite) | （未填简介） | 浏览器界面 | 1 | JavaScript | 2026-11-05 |  |
| [1362278443/dsh-airp](https://github.com/1362278443/dsh-airp) | （未填简介） | 世界书策略 | 0 | TypeScript | 2026-12-20 | 检出插件接口 |
| [BaiLuNuanKong/dsh-tavern-mcp](https://github.com/BaiLuNuanKong/dsh-tavern-mcp) | DSH Tavern 的 MCP stdio 服务器：带本地守卫的宿主 RPC 工具，用于资料库、卡片生命周期、预设、迁移、诊断与观察。 | - | 0 | JavaScript | 2026-12-18 |  |
| [SuperAlways/dsh-changsheng-tavern](https://github.com/SuperAlways/dsh-changsheng-tavern) | （未填简介） | - | 0 | - | 2026-12-18 |  |
| [YuiZhushi/dsh-tavern-prejudge](https://github.com/YuiZhushi/dsh-tavern-prejudge) | （未填简介） | 标准清单、宿主接口、浏览器界面、结算接管 | 0 | JavaScript | 2026-12-31 | 检出 dsh 清单特征 |
| [Z200209/dsh-tavern-kit](https://github.com/Z200209/dsh-tavern-kit) | （未填简介） | - | 0 | JavaScript | 2026-11-24 |  |
| [hydraundkyra-collab/dsh-tavern-drawassistant](https://github.com/hydraundkyra-collab/dsh-tavern-drawassistant) | （未填简介） | - | 0 | JavaScript | 2026-12-30 |  |
| [hydraundkyra-collab/dsh-tavern-videodirector](https://github.com/hydraundkyra-collab/dsh-tavern-videodirector) | （未填简介） | - | 0 | JavaScript | 2026-12-26 |  |
| [melanicarus-droid/dsh-tavern-plugin-wbmonitor](https://github.com/melanicarus-droid/dsh-tavern-plugin-wbmonitor) | （未填简介） | - | 0 | JavaScript | 2026-12-21 |  |
| [molia1911/dsh-tavern-creation-reference](https://github.com/molia1911/dsh-tavern-creation-reference) | DSH Tavern、AIStudio 与内容 Agent 三方开发参考：当前源码事实、协作交接、卡包与 GameMode 说明和核验工具 | - | 0 | JavaScript | 2026-12-28 |  |
| [nanshan69/dsh-tavern-gate](https://github.com/nanshan69/dsh-tavern-gate) | （未填简介） | - | 0 | JavaScript | 2026-10-26 |  |
| [q35888/dsh-tavern-z](https://github.com/q35888/dsh-tavern-z) | 酒馆 Z — 面向中文用户的沉浸式 DSH 角色扮演套件（基于 dsh-tavern-v3 二次增强） | - | 0 | JavaScript | 2026-12-27 |  |
| [sjennxienkdi/dsh-tavern-bundle](https://github.com/sjennxienkdi/dsh-tavern-bundle) | （未填简介） | - | 0 | TypeScript | 2026-09-01 |  |
| [timelic/dsh-tavern-ui](https://github.com/timelic/dsh-tavern-ui) | 面向 DSH Tavern 与插件作者的 React 组件库和 dumi 交互手册 | 正文渲染、文档标注 | 0 | TypeScript | 2026-12-31 | 检出插件接口 |
| [tridkx/dsh-skill-tavern-ops](https://github.com/tridkx/dsh-skill-tavern-ops) | （未填简介） | - | 0 | - | 2026-08-30 |  |
| [tueyk/dsh-tavern-continuity](https://github.com/tueyk/dsh-tavern-continuity) | （未填简介） | - | 0 | JavaScript | 2026-12-22 |  |
| [xz-dev/dsh-notify](https://github.com/xz-dev/dsh-notify) | pi-notify, ask-user semantic hooks, and Herdr agent state for DeepSeek Harness | 界面状态 | 0 | JavaScript | 2026-12-16 | 检出插件接口 |

---

## 数据说明

- 结构化数据见同目录 `plugins.json`，除 `stars`/`language`/`topics`/`pushed_at`/`archived`/`license`/`is_fork` 外，另含 `official_listed`、`official_category`、`code_features`、`capabilities`、`has_manifest`、`in_scope_reason` 字段，便于按「是否官方清单收录」「检出的插件特征」「能力维度」二次筛选。
- `in_scope_reason` 取值：`官方清单`（来自官方 Wiki 专属插件清单）、`代码特征`（检出插件接口串）、`关键词`（名称/简介/主题同时命中 DSH 系与酒馆系）。
- `capabilities` 由代码特征映射所得，取值包括：标准清单、宿主接口、能力探测、浏览器界面、正文渲染、前端调宿主、轮次回调、结算接管、提示词注入、世界书策略、独立玩法、压缩策略、历史策略、界面状态、后台任务、数据持久化、版本条件、卡内插件、文档标注。
- 官方 Wiki《DSH Tavern 专属插件清单》是本目录的权威参照；其中标注「已内置」的插件，核心能力已并入酒馆本体，一般无需重复安装。
- 更新方式：定时任务周期重跑双通道检索并覆盖本文件与 `plugins.json`；新增／消失／信息变动会同步推送到会话。
