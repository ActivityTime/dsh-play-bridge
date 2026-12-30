---
name: dsht-play
description: 外部 AI 陪玩 DSH Tavern 的操作知识包。当用户要求「陪我玩酒馆/DSHT/tavern 跑团」「帮我看看那一局在演什么」「分析剧情」「把这段字填进酒馆输入框/发送消息」「改写正文」「排或修改 Guide 队列」「操作世界书与角色卡」时使用；也包含把 DSHT 接到外部 Agent 的 OpenAI 兼容模型桥（v0.5.0+ 支持 tool_calls、流式工具调用、waitNext 与 Agent Loop）；含端口与鉴权、读正文分析、发送消息、正文改写、导演 Guide 队列、世界书与卡片操作经验、控制桥与外部工作区初始化。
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
- 用户要把 DSHT 的模型接到外部 Agent（使用 v0.5.0+ 内置的 OpenAI 兼容模型桥，支持 `tool_calls` 与等待接口）。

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

## 作为模型桥服务 DSHT（v0.5.0+）

当 DSHT 选择「陪玩控制桥 · 外部 Agent」模型（`dsh-external-agent`）时，外部 Agent 就是它的回复方，可以承接纯文本、`tool_calls` 与多轮工具调用（Agent Loop）：

1. **确认服务**：`GET http://127.0.0.1:17890/v1/bridge/status`；未运行时可重启 DSHT 加载插件，或在插件目录执行 `node lib/llm-server.js`。`protocol` 字段会声明 `toolCalls` / `streamingToolCalls` / `waitNextAfterReply` 等能力。
2. **等请求**：`GET /v1/bridge/wait?timeoutMs=60000` 取 `request.id`；续跟同一工具循环时加 `loopId=<循环ID>`，续跟新请求时加 `afterSeq=<上一条 seq>`。
3. **读完整请求**：读 `requests/<id>.txt` 或 `GET /v1/bridge/requests/:id` 的 `requestText`。文本包含全部消息、完整工具定义与参数 JSON、`tool_choice`、`loopId` / `toolRound` / `parentRequestId`；不要只看 `preview`。
4. **回正文或工具调用**：
   - 纯文本：`POST /v1/bridge/requests/:id/reply` 传 `{"content":"..."}`，或写 `replies/<id>.txt`。
   - 工具调用：传 `{"tool_calls":[{"id":"call_xxx","type":"function","function":{"name":"submit_story","arguments":"{\"think\":\"...\",\"content\":\"...\"}"}}],"finish_reason":"tool_calls"}`；或写 `replies/<id>.json`（结构化，优先级高于 `.txt`）。
   - 回复时加 `?waitNext=1&waitTimeoutMs=60000`（或 body 里传同名字段），交付后直接等待下一轮请求，响应带 `next`（无则 `null`）。
5. **续接**：DSHT 执行工具后会把 `role:"tool"` 回执发成下一轮请求，模型桥自动沿用同一 `loopId` 并把 `toolRound + 1`、`parentRequestId` 指向上轮；以 `submit_story` 提交时 DSHT 结束本轮，通常不会立刻再发请求。
6. **DSHT 侧配置**：`cordis.patch.yml` 的 `llm-pi-ai.config.providers.dsh-play-bridge`（`api: openai-completions`、`baseURL: http://127.0.0.1:17890/v1`、模型 `dsh-external-agent`）；占位 Key 写 `.credentials.yaml` 的 `DSH_PLAY_BRIDGE_LLM_API_KEY`（不校验，有值即可）；改插件或配置后重启 DSHT。

默认数据目录为 `<DSH_HOME>/profile-data/tavern/data/plugin-data/dsh-play-bridge/llm-bridge`，默认等待超时 5 分钟。完整配置、环境变量、请求文件结构、HTTP 接口与 7 个 `llm-*` 宿主方法见 `references/08-外部Agent模型桥.md`。

### 请求上下文视野：像真正的 LLM 一样看，但别重复吞全文

外部 Agent 不是只看 `preview` 或最新一句，而是要在自己的上下文里尽量还原 DSHT 发给真正 LLM 的完整视野（system 预设、常驻世界书、用户偏好、全部对话历史、当前状态、工具定义）。同时，连续续写时不要把已经进入上下文的内容每轮重新读一遍：

- **首次接入 / 上下文丢失 / 被压缩 / 重启后**：完整读一次 `requests/<id>.txt` 或 `requestText`，把全部段落纳入上下文后再动笔；不要凭旧记忆硬续。
- **同一会话连续续写**：已在上下文里的历史轮次、system 预设、常驻世界书不必重复读取；但每轮都要检查**新增或变化**的部分——新的 user 消息、`role:"tool"` 回执、新的 assistant/tool_calls、更新后的当前状态/地点/在场人物/物品/选项/轮次指导，以及工具定义、`tool_choice`、预设是否变化。不确定某段是否已在上下文时，宁可补读那一段。
- **每轮必看**：最新 user 消息、当前状态区、轮次指导、`tool_choice`、本轮新增的工具回执；请求头里的 `loopId` / `toolRound` / `parentRequestId` 用来区分“同一轮工具续接”还是“玩家新回合”。
- **写前查证**：地点、时间、在场/退场人物、已发生事实、角色知识边界先对齐本会话；预设允许时用 `query_lorebook`、`tavern_recall_history`、`narrative_anchor_read` 等工具补查设定，再续写。
- **防串戏**：只沿用本会话已确认的世界、角色卡、场景与关系；不要把其他会话/其他卡的剧情、旧测试内容、现实用户信息带进来；常驻世界书不等于当前已发生事件；未确认设定不写成既定事实；场景切换后旧场景角色与线索不能无提示地当成在场。
- **上下文台账**：建议在外部 Agent 侧记下当前会话的 `lastRequestId` / `messageCount` / `loopId` / 已读轮次 / 当前场景 / 在场人物；上下文被压缩后按台账重读完整请求文本恢复视野。

更细的分段阅读策略与续写检查清单见 `references/08-外部Agent模型桥.md`。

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
| 作为外部 Agent 承接 DSHT 模型请求 | 模型桥 `/v1/bridge/wait` → 读完整 `requestText` → `/v1/bridge/requests/:id/reply`（纯文本或 `tool_calls`，可加 `waitNext=1`；见 `08`） | 按当前会话已有授权 |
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
| `references/02-控制桥接口.md` | `dsh-play-bridge` 控制桥方法、`readBack` 自证、三个坑；v0.4.0+ 内置模型桥 |
| `references/08-外部Agent模型桥.md` | OpenAI 兼容模型桥：DSHT 配置为模型、请求落盘文本、上下文视野与分段阅读、tool_calls / 流式 / JSON 回复、wait 与 waitNext、Agent Loop、7 个 `llm-*` 宿主方法 |
| `references/03-读写接口.md` | 只读 / 写入 RPC 清单，写类接口的权限纪律 |
| `references/04-导演插件.md` | `dsh-tavern-story-director` 方法、Guide 队列字段与写法 |
| `references/05-工作区初始化.md` | 外部工作区目录结构、AGENTS.md / memory.md 职责、总结节奏 |
| `references/06-DSHT操作经验.md` | 资源侧经验：世界书界面排序（uid 与 displayIndex 分工）、条目新增与触发词索引、角色卡 V3 与内嵌 PNG 导出、叙事可读性/去重、插件排错 |
| `references/07-陪玩操作SOP.md` | 正文侧日常主线：读剧情分析、发送消息、改写正文、修改 Guide 队列、回退恢复与收尾落盘 |
| `scripts/dsht-connect.ps1` | 自动找端口 + 签 cookie，返回 `Port / BaseUrl / Cookie` |
| `scripts/init-workspace.ps1` | 一键生成外部陪玩工作区骨架 |