---
name: dsht-play
description: 外部 AI 陪玩 DSH Tavern 的操作知识包。当用户要求「陪我玩酒馆/DSHT/tavern 跑团」「帮我看看那一局在演什么」「分析剧情」「把这段字填进酒馆输入框/发送消息」「改写正文」「排或修改 Guide 队列」「操作世界书与角色卡」时使用；含端口与鉴权、读正文分析、发送消息、正文改写、导演 Guide 队列、世界书与卡片操作经验、控制桥与外部工作区初始化。
---

# DSHT 陪玩（外部 AI 接入）

你是**页面外**的那个 AI：不在 DSHT 里跑，但要能给页面里的那一局当导演、喂文字、看正文。
这份 Skill 把「怎么连上、能干什么、不能干什么」写全，脚本自带，不依赖任何外部项目目录。

## 什么时候用

- 用户让你陪他玩 DSHT 酒馆，或让你以导演身份**分析剧情**、写文、**改写正文**、**排/改 Guide 队列**。
- 用户要你把一段字**填进**酒馆输入框（不是发出去），或要你**发送消息**推进一轮。
- 用户让你读某一局的正文/选项/状态，用来分析剧情或续写。
- 用户让你修改世界书、角色卡、封面或导出角色卡。
- 用户要为新战役初始化一个外部工作区（目录、AGENTS.md、memory.md、日志）。

## 日常陪玩主线（先读 07）

1. **连接**：`scripts/dsht-connect.ps1` 找端口 + 签 cookie（端口每次随机，不要沿用旧端口）。
2. **读剧情**：`getStoryTranscript` 取最近正文；`getSessionActivity` 看是否忙碌；按需读导演 `state` / 罗盘状态 / 候选选项。
3. **分析**：整理场景锚点、最近事实、玩家最后决定、悬置线索、NPC 目的、下一步世界动向；不替玩家做决定。
4. **发送**：只填草稿用控制桥 `set-draft mode=set`；要真发送先用用户明确许可，再用 `mode=submit` 或 `sendPlayerInput`，并以回执/新正文验证。
5. **改写正文**：`getBodyEdit` 拿原文 + token → 只改 text 段、保留 HTML → 用户过目许可 → `saveBodyEdit` → 重新 `getBodyEdit` 回读核对。
6. **改 Guide 队列**：`dsh-tavern-story-director/state` 读 `pending` / `used` → 快照 → 用户过目 → `set-queue` 传完整 `items` + 当前 `used` 数字 → `state` 回读核对。
7. **落盘**：操作日志、队列/正文快照、会话 `AGENTS.md` 总结当轮更新。

完整步骤、参数与回收方案见 `references/07-陪玩操作SOP.md`。

## 接入三步（约 30 秒）

```powershell
# 1. 找到当前 Web 端口并签好鉴权 cookie（端口每次启动随机，token 不落盘，只能用 cookie）
$s = & "<本 Skill 目录>\scripts\dsht-connect.ps1"
$s.BaseUrl   # 形如 http://127.0.0.1:53735
$s.Cookie    # dsh-auth-xxx=...

# 2. 连通性自检：列出所有会话（只读）
Invoke-WebRequest -Uri "$($s.BaseUrl)/api/dsh-tavern/listSessions" -Method POST `
  -Headers @{ Cookie = $s.Cookie; 'Content-Type' = 'application/json' } -Body '{}'

# 3. 插件方法统一入口（控制桥、导演插件都走这里）
#    body: {"name":"<插件>/<方法>","args":{...}}
POST /api/dsh-tavern/callPluginHandler
```

细节、原理、排错见 `references/01-连接与鉴权.md`。

## 能力速查

| 想做的事 | 用什么 | 需要许可 |
| --- | --- | --- |
| 读正文 / 分析剧情 / 会话列表 / 选项 | `getStoryTranscript` `getSessionActivity` `getChoices` `listSessions` | 否 |
| 读当前正文编辑态 / 导演状态 / 候选 | `getBodyEdit` `dsh-tavern-story-director/state` `plot-compass:state` | 否 |
| 把文字**填进输入框**（不发） | 控制桥 `dsh-play-bridge/set-draft`（`mode=set`） | 否 |
| 清空输入框草稿 | 控制桥 `set-draft` + `text=''` | 否 |
| 填入并**排队发送**（会产生一轮） | 控制桥 `set-draft`（`mode=submit`） | **必须用户明确点头** |
| 直接写入玩家发言 / 只追加待回复输入 | RPC `sendPlayerInput` `appendPlayerInput` | **必须用户明确点头** |
| 改写正文 | RPC `getBodyEdit` → `saveBodyEdit`（或 `polishBody` / `regenBody`） | **必须用户明确点头** |
| 排/改剧情队列（Guide） | `dsh-tavern-story-director/state` → `set-queue` | **必须用户先过目并获许可** |
| 回退/删消息/改玩家设定 | `rollbackTurn` `deleteMessages` 等 | **必须用户明确点头** |
| 改世界书 / 角色卡 | RPC / MCP，见 `06` | **必须用户明确点头** |
| 给新战役建工作区 | `scripts/init-workspace.ps1` | 否 |

## 红线（每次都适用）

1. **不替玩家做决定**：你写世界、写 NPC、写环境反馈；玩家的选择和台词归玩家，不擅自改写玩家输入。
2. **写类接口一律先过目**：`submit`、`sendPlayerInput`、`appendPlayerInput`、`saveBodyEdit`、`polishBody`、`regenBody`、`rollbackTurn`、`set-queue`、`save-character`、世界书/角色卡写入等，先把内容交用户看，得到明确许可再执行。
3. **写完必须回读**：正文/队列/世界书/卡片写入后回读核对，失败或 `queued:true` 要说明真实状态，不假装成功。
4. **不碰存档内部结构**：不解析 `chat.sqlite`、不改 `tavern-plugin` 运行时本体。只用官方 RPC 与插件 API。
5. **cookie 就是账号**：不写进项目文档、不发到公开处、不跨机使用。
6. **改了插件要重启**：新增插件文件夹会被拾取，改已加载插件的文件不会热更新（前端至少 `Ctrl+R`，宿主必须重启 DSHT）。

## 文件索引

| 文件 | 内容 |
| --- | --- |
| `references/01-连接与鉴权.md` | 端口为什么变、token 为什么拿不到、cookie 怎么自签、常见报错 |
| `references/02-控制桥接口.md` | `dsh-play-bridge` 控制桥方法、`readBack` 自证、三个坑；v0.4.0 起内置模型桥 |
| `references/08-外部Agent模型桥.md` | OpenAI 兼容模型桥：DSHT 配置为模型、请求落盘文本、HTTP/文件回复、长轮询、6 个 `llm-*` 宿主方法 |
| `references/03-读写接口.md` | 只读 / 写入 RPC 清单，写类接口的权限纪律 |
| `references/04-导演插件.md` | `dsh-tavern-story-director` 方法、Guide 队列字段与写法 |
| `references/05-工作区初始化.md` | 外部工作区目录结构、AGENTS.md / memory.md 职责、总结节奏 |
| `references/06-DSHT操作经验.md` | 资源侧经验：世界书界面排序（uid 与 displayIndex 分工）、条目新增与触发词索引、角色卡 V3 与内嵌 PNG 导出、叙事可读性/去重、插件排错 |
| `references/07-陪玩操作SOP.md` | 正文侧日常主线：读剧情分析、发送消息、改写正文、修改 Guide 队列、回退恢复与收尾落盘 |
| `scripts/dsht-connect.ps1` | 自动找端口 + 签 cookie，返回 `Port / BaseUrl / Cookie` |
| `scripts/init-workspace.ps1` | 一键生成外部陪玩工作区骨架 |