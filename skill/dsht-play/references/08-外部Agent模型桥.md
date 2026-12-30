# 内置 LLM 模型桥（OpenAI 兼容服务器）

`dsh-play-bridge` 从 **v0.5.0** 起内置 OpenAI 兼容 HTTP 服务 `lib/llm-server.js`（模型桥协议 **1.1.0**），让 DSHT 可以把「外部 Agent」当成一个完整可用的模型：

1. DSHT 向模型桥发 `/v1/chat/completions`；
2. 模型桥把**完整请求**写成可读文本（`requests/<id>.txt`）并放进待回复列表；
3. 外部 Agent 读取请求，把回复正文或 `tool_calls` 交回（HTTP 回复接口或写 `replies/<id>.txt` / `replies/<id>.json`）；
4. 模型桥按 OpenAI Chat Completions 协议把结果返回给 DSHT（SSE 流式或非流式 JSON，支持 `tool_calls`、`reasoning_content`、`finish_reason`、`usage`）；
5. DSHT 执行工具后发起下一轮请求，外部 Agent 通过 `wait` / `waitNext` 续接，直到本轮结束。

只监听本机回环地址，不读写存档、不改 DSHT 本体。

## 启停与地址

- **随插件自动启动**：DSHT 加载 `dsh-play-bridge` 时自动启动（`DSH_PLAY_BRIDGE_LLM_AUTOSTART=0` 可关闭）。
- **也能独立跑**：在插件目录执行 `node lib/llm-server.js`（或 `npm run llm-server`）。
- 默认地址：
  - Base URL：`http://127.0.0.1:17890/v1`
  - 模型 ID：`dsh-external-agent`
  - 请求等待回复超时：`300000` ms（5 分钟）
- 环境变量覆盖：`DSH_PLAY_BRIDGE_LLM_HOST`、`DSH_PLAY_BRIDGE_LLM_PORT`、`DSH_PLAY_BRIDGE_LLM_MODEL`、`DSH_PLAY_BRIDGE_LLM_TIMEOUT_MS`、`DSH_PLAY_BRIDGE_LLM_DATA`、`DSH_PLAY_BRIDGE_LLM_AUTOSTART`。
- 数据目录默认：`<DSHT 数据>/plugin-data/dsh-play-bridge/llm-bridge`（本机即 `E:\MyWorkSpace\.dsh\profile-data\tavern\data\plugin-data\dsh-play-bridge\llm-bridge`）。

### 在 DSHT 里配置为模型

`cordis.patch.yml` 的 `llm-pi-ai.config.providers` 下加一个提供商：

```yaml
      dsh-play-bridge:
        displayName: 陪玩控制桥 · 外部 Agent
        apiKeyEnv: DSH_PLAY_BRIDGE_LLM_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:17890/v1
        models:
          - id: dsh-external-agent
            name: 外部 Agent（模型桥）
```

- `apiKeyEnv` 对应的值只是本地占位（服务不校验），在 `.credentials.yaml` 的 `refs` 写入 `DSH_PLAY_BRIDGE_LLM_API_KEY: sk-dsh-play-bridge-local`。
- 改插件与配置后需**重启 DSHT** 生效；在酒馆设置里选提供商「陪玩控制桥 · 外部 Agent」与模型「外部 Agent（模型桥）」即可。

## 数据目录与文件

```text
<llm-bridge>/
├── server.json              # 服务状态（pid/port/baseURL/model/dataDir）；独立或宿主启动都会写，stop 时删
├── requests/
│   ├── latest.txt           # 最新一次请求的可读文本（给外部 Agent 直接读）
│   ├── pending.txt          # 所有等待回复的请求清单
│   ├── <id>.txt             # 每次请求一份完整可读文本
│   └── <id>.json            # 同内容的机器可读版本（?raw=1 时内存记录可看原始请求体）
├── replies/
│   ├── <id>.txt             # 外部 Agent 写入纯文本回复；每 350ms 轮询，文件大小稳定一次后消费并移入 used/
│   ├── <id>.json            # 结构化回复（content/tool_calls/reasoning/finish_reason），优先级高于 .txt
│   └── used/
└── responses/
    ├── <id>.txt / <id>.json # 实际返回给 DSHT 的回复存档（含结构化 toolCalls / finishReason / reasoning）
    ├── <id>.late.txt        # 超时后才交回的迟到回复文本
    └── <id>.late.json       # 迟到回复的结构化版本
```

请求 ID 形如 `req-<base36时间>-<6位hex>`。请求文本包含：请求 ID、时间、模型、流式标记、消息数、工具数、`loopId`、`toolRound`、`parentRequestId`、`tool_choice`、运行参数、逐条消息、**完整工具定义**（描述 + 参数 JSON）以及回复指引。

## OpenAI 兼容接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/`、`/v1` | 服务信息与接口提示 |
| GET | `/v1/models`（也支持 `/models`） | 返回模型列表（`id: dsh-external-agent`） |
| POST | `/v1/chat/completions`（也支持 `/chat/completions`） | OpenAI Chat Completions；`stream:true` 走 SSE，`stream:false` 返回普通 JSON |

### 非流式响应

`choices[0].message` 按实际回复返回：

- `content`：正文；只有工具调用而无正文时为 `null`；
- `reasoning_content`：外部 Agent 提供的推理文本（可选）；
- `tool_calls`：标准 OpenAI 数组（`id` / `type:"function"` / `function.name` / `function.arguments` 字符串）；
- `finish_reason`：`stop` 或 `tool_calls`；
- `usage`：按 `stream_options.include_usage` 返回，计入正文、推理与工具调用字符。

### 流式 SSE

- 先发 assistant role 分片，等待回复期间每 10 秒发 `: keepalive` 注释；
- 收到回复后依次发 `delta.reasoning_content`（若有）、`delta.content`（≤160 字分片）、标准 `delta.tool_calls` 增量分片（含 `index`、`id`、`type`、`function.name`、`function.arguments` 增量）；
- 最后发 `finish_reason` 分片、可选 usage 块，再发 `data: [DONE]`；
- 超时（默认 5 分钟）或 DSHT 中断连接时返回占位说明文本（或记录为 interrupted），不让 DSHT 卡死；超时后才到的回复存为 `responses/<id>.late.txt` / `.late.json`。

## 回复格式

回复 JSON 支持以下字段（`content`/`text`、`reasoning`/`reasoning_content`、`tool_calls`/`toolCalls`、`finish_reason`/`finishReason` 二选一）：

```json
{
  "content": "纯文本回复",
  "reasoning": "可选推理",
  "tool_calls": [
    {
      "id": "call_xxx",
      "type": "function",
      "function": {
        "name": "submit_story",
        "arguments": "{\"think\":\"...\",\"content\":\"...\"}"
      }
    }
  ],
  "finish_reason": "tool_calls"
}
```

规则：

- `content` 与 `tool_calls` 不能同时为空（HTTP 400）；非法 `function.arguments` JSON 返回 400。
- `tool_calls` 支持标准 `function` 包装，也支持 `{name, arguments}` 简写；缺省 `id` 自动补 `call_` 前缀随机 id；`arguments` 为对象时自动 JSON 化；空 arguments 规范为 `"{}"`。
- 有 `tool_calls` 且未给 `finish_reason` 时自动为 `tool_calls`；否则为 `stop`。只给正文但传了 `tool_calls` 会被纠正为对应值。
- `content` 与 `tool_calls` 可以同时存在（按 OpenAI 语义一起返回）。
- 文件回复：`replies/<id>.json` 走结构化解析，优先级高于 `replies/<id>.txt`；消费后移入 `replies/used/`。

## HTTP 桥接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/v1/bridge/status` | 运行状态、端口、baseURL、模型、数据目录、待回复列表、接口清单与 `protocol` 能力声明（`chatCompletions` / `streaming` / `toolCalls` / `streamingToolCalls` / `finishReasons` / `waitLongPoll` / `waitNextAfterReply` / `fileReplyText` / `fileReplyJson`） |
| GET | `/v1/bridge/requests?status=&limit=&loopId=` | 请求列表；`status` 可筛 `waiting`/`answered`/`timeout`/`interrupted`/`error`，`loopId` 按循环过滤 |
| GET | `/v1/bridge/requests/latest` | 最近一条请求（含 `requestText`） |
| GET | `/v1/bridge/requests/:id?raw=1` | 单条请求详情（含 `requestText`、`messages`；`raw=1` 附带原始请求体） |
| POST | `/v1/bridge/requests/:id/reply` | 交付回复：JSON 支持 `content`/`tool_calls`/`reasoning`/`finish_reason`，也支持 `Content-Type: text/plain` 直接传正文；query/body 可带 `waitNext=1`、`waitTimeoutMs` |
| POST | `/v1/bridge/reply` | 同上，body 里带 `id`；若只有一条待回复请求可省略 `id` |
| GET | `/v1/bridge/wait?timeoutMs=&afterSeq=&loopId=` | 长轮询取待回复请求；`afterSeq` 只取 `seq` 更大的请求，`loopId` 只取该循环的请求；没有则等到超时返回 `request:null` |

`wait` 的 `timeoutMs` 默认 30000，服务端上限 120000 ms。

回复成功结果：`{ok:true, delivered:true, id, contentChars, toolCallCount, finishReason, source}`；迟到回复返回 `{ok:true, late:true, delivered:false}`。带 `waitNext=1` 时，成功交付后继续等待下一条请求，响应附加 `next`（下一轮请求详情，超时为 `null`）与 `nextPendingCount`；`waitTimeoutMs` 默认 60000。

## Agent Loop：等待 → 读请求 → 回复 → 续接

模型桥用 `loopId` / `toolRound` / `parentRequestId` 追踪工具续接：

- 新玩家轮次的第一条请求：`loopId` 等于自身请求 ID，`toolRound: 0`，`parentRequestId: ""`。
- 模型桥交付带 `tool_calls` 的回复后，会登记每个 `tool_call id`；DSHT 执行工具并带着 `role:"tool"`（`tool_call_id`）或 assistant `tool_calls[].id` 发起下一轮请求时，模型桥自动匹配归属：沿用父 `loopId`，`toolRound = 父轮次 + 1`，`parentRequestId = 父请求 ID`。
- 没有匹配到已登记归属的请求视为新循环（如玩家发送了新消息）。

推荐的外部 Agent 循环：

1. `GET /v1/bridge/wait?timeoutMs=60000` 等请求；若在追踪某个工具循环，加 `loopId=<循环ID>`；若刚回复过某条请求并想等之后的新请求，加 `afterSeq=<该请求 seq>`。
2. 用 `request.id` 读取完整请求文本（`requests/<id>.txt` 或 `requestText`），检查工具定义、`tool_choice`、`loopId`、`toolRound` 与最新消息。
3. 生成回复：
   - 若预设要求工具（如 `tool_choice:"required"` 与 `submit_story`），返回标准 `tool_calls`；
   - 否则返回 `content`。
4. 交付并续接：`POST /v1/bridge/requests/<id>/reply?waitNext=1&waitTimeoutMs=60000`，响应里的 `next` 就是下一轮请求详情；若为 `null`，说明等待窗口内没有新请求。
5. 工具调用的下一轮请求会带 `role:"tool"` 回执，继续第 2 步，直到本轮结束。

注意：

- `submit_story` 这类“成功后结束本轮”的终态工具执行后，DSHT 通常不会立刻发起下一轮模型请求，因此 `waitNext` 可能等到超时返回 `next:null`；这不是错误。等玩家下一次输入时再调用 `wait`（可带 `afterSeq`）即可。
- 长时间等待请用 30–60 秒的 `timeoutMs` 并在外部循环重试；不要用无限阻塞。
- 请求文本里的 `preview` 字段只是列表摘要，必须读完整 `requestText` / `.txt` 才能看到全部消息与完整工具参数。

## 上下文视野与阅读策略（贴近真正 LLM 的上下文）

外部 Agent 要尽量还原 DSHT 发给真正 LLM 的完整上下文视野，而不是只看 `preview`、最新一条消息或上轮残片；但同一会话连续续写时，也不必每轮把全文重新读一遍。核心原则是：**每段都要在上下文中有出处；已在上下文里的常驻段和历史轮次可复用，新增或变化的部分必须补读。**

### 请求分段：什么时候读什么

| 请求段落 | 首次 / 新会话 / 上下文丢失 | 连续续写同一会话 |
| --- | --- | --- |
| 请求头（id、seq、loopId、toolRound、parentRequestId、tool_choice、参数） | 完整看 | 每轮看（判断新回合还是工具续接） |
| system 预设、system_append、常驻 lorebook、user_preferences | 完整读，纳入上下文 | 已在上下文则不重读；检测到内容或预设变化时重读 |
| 历史消息（user / assistant / 工具调用与工具回执） | 完整读，建立对话连续性 | 只看新增消息（按 `messageCount`、上轮已读条数或 diff 定位）；`role:"tool"` 回执与新的 `assistant/tool_calls` 必看 |
| 最新 user 消息、当前状态、地点/人物/物品/选项、轮次指导 | 完整读 | 每轮必读（这些通常每轮变化） |
| 工具定义（描述 + 参数 JSON） | 完整读，知道可调什么与必填字段 | 工具数或工具列表变化时重读；未变化可沿用上下文 |
| `preview` / 请求列表摘要 | 只用于定位，不当正文读 | 只用于定位 |

### 实际操作

1. **首次接入或上下文恢复**：`requests/<id>.txt` 或 `requestText` 从头读一遍，确认 system、常驻设定、历史消息、当前状态、工具定义都已进入上下文；如果此前上下文被摘要压缩、换会话或进程重启，按完整请求重建，不凭记忆补。
2. **连续回合增量补齐**：对比上次记录的 `messageCount` / `loopId` / `toolRound` 与本次请求：
   - `messageCount` 增加：读新增的那部分消息（含工具回执与新的状态区）；
   - `toolRound` 增加且 `loopId` 相同：说明是同一回合的工具续接，只需读新增的工具结果与本轮提示，无需重吞旧剧情；
   - `loopId` 变化：通常是玩家新回合或新循环，重新确认最新 user 消息、当前状态与轮次要求。
3. **按需检索而非重复灌入**：需要世界书细节、历史原文或锚点记忆时，优先调用请求里开放的工具（如 `query_lorebook`、`tavern_recall_history`、`narrative_anchor_read`）查指定条目，而不是每轮重读整份常驻世界书。
4. **保持外部上下文台账**：建议为每个会话记录 `lastRequestId` / `lastSeq` / `messageCount` / `loopId` / 已覆盖的消息范围 / 当前场景与在场人物 / 已读过的常驻块。上下文被压缩或丢失时按台账重读全量请求。

### 续写前防串戏检查

- **世界与卡**：只使用当前请求的 system 预设与角色卡/世界书确认过的设定；不把其他会话、其他角色卡、旧测试内容或现实用户信息带进剧情。
- **场景与时空**：确认当前时间、地点、在场人物、已退场人物；场景切换后，旧场景角色与线索不能无提示地当作仍在场。
- **事实与连续性**：上一轮发生的事、消耗的物品、离开/死亡/NPC 状态要与已读历史一致；常驻世界书是规则与背景，不等于“此刻已经发生”。
- **角色知识边界**：角色只知道自己经历或被告知的事，不把玩家/其他角色的秘密自动全知；未确认的设定标为推测或不写。
- **格式与工具**：确认本轮 `tool_choice`、必填工具（如 `submit_story` 的 `think`/`content`）与预设格式要求；提交前确认正文是基于完整新鲜的上下文，而不是只看 preview 写出来的。

### 外部 Agent 最小工作流（PowerShell）

```powershell
# 1. 等 DSHT 发来请求（长轮询，最多等 60 秒）
$r = Invoke-RestMethod 'http://127.0.0.1:17890/v1/bridge/wait?timeoutMs=60000'
if ($r.request) {
  $id = $r.request.id
  # 2. 读完整请求文本
  $req = Invoke-RestMethod "http://127.0.0.1:17890/v1/bridge/requests/$id"
  $req.requestText
  # 3. 生成回复并交回；waitNext=1 直接等下一轮
  Invoke-RestMethod "http://127.0.0.1:17890/v1/bridge/requests/$id/reply?waitNext=1&waitTimeoutMs=60000" -Method Post `
    -ContentType 'application/json; charset=utf-8' `
    -Body (@{ content = '你的回复正文' } | ConvertTo-Json) | ConvertTo-Json -Depth 6
}
```

工具调用回复示例：

```powershell
$argsJson = (@{ think = '剧情推演'; content = '完整正文' } | ConvertTo-Json -Compress)
$reply = @{
  finish_reason = 'tool_calls'
  tool_calls = @(@{
    id = 'call_submit_001'
    type = 'function'
    function = @{ name = 'submit_story'; arguments = $argsJson }
  })
} | ConvertTo-Json -Depth 8
# POST 到 /v1/bridge/requests/<id>/reply
```

也可以完全不碰 HTTP：读 `requests/latest.txt` 后把正文写入 `replies/<id>.txt`，或把结构化 JSON 写入 `replies/<id>.json`（UTF-8）。

## 宿主侧控制方法（走 `callPluginHandler`）

`dsh-play-bridge` 从 v0.5.0 共 13 个宿主方法：控制桥 6 个 + 模型桥控制 7 个。

| 方法 | 参数 | 说明 |
| --- | --- | --- |
| `dsh-play-bridge/llm-status` | — | 查看模型桥是否运行、版本、端口、baseURL、模型、待回复数、数据目录、`protocol` 能力；未运行返回 `running:false` 与提示 |
| `dsh-play-bridge/llm-start` | `port?`、`timeoutMs?`、`dataDir?` | 启动模型桥（已运行则直接返回现状） |
| `dsh-play-bridge/llm-stop` | — | 停止模型桥 |
| `dsh-play-bridge/llm-requests` | `status?`、`limit?`、`loopId?` | 列出请求（同 HTTP `/v1/bridge/requests`） |
| `dsh-play-bridge/llm-read` | `id`、`raw?` | 读取单条请求详情（含 `requestText`、`messages`） |
| `dsh-play-bridge/llm-wait` | `timeoutMs?`、`afterSeq?`、`loopId?` | 等待下一轮请求；返回 `{ok, request, pendingCount}`（超时 `request:null`） |
| `dsh-play-bridge/llm-reply` | `id`、`content`/`text`、`reasoning?`、`tool_calls?`/`toolCalls?`、`finish_reason?`/`finishReason?`、`waitNext?`、`waitTimeoutMs?` | 交付外部 Agent 回复；带 `waitNext` 时返回 `next` 与 `nextPendingCount` |

## 边界与注意

- 只监听 `127.0.0.1`，不对外网开放；服务不校验 API Key。
- 模型桥等待回复时，DSHT 那一轮生成处于等待状态；外部 Agent 要及时读、及时回。超时会返回占位文本而不是报错。
- DSHT 的剧情预设常带 `tool_choice:"required"` 与 `submit_story` 等工具；v0.5.0 已支持返回标准 `tool_calls` 并由 DSHT 实际执行。实测（2026-12-31）：测试会话发起 25 条消息 / 10 个工具的流式请求，外部 Agent 用 `submit_story(think, content)` 回复后，DSHT 日志出现 `tool/call` 与 `execute.complete`（`isError:false`），会话预览更新为新正文（`messageCount` 11→13、`lastRole:assistant`）。
- `dataDir` 默认在 `plugin-data` 下（不在插件仓库内）；测试时可用 `DSH_PLAY_BRIDGE_LLM_DATA` 或 `-DataDir` 指向临时目录。
- 改 `lib/llm-server.js` / `lib/index.js` 后需重启 DSHT 才会生效。
