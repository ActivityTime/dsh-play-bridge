# 07 陪玩操作 SOP（读剧情 · 发送 · 改写 · Guide）

这篇是外部 AI 陪玩 DSHT 的**正文侧操作主线**。`02` 讲控制桥、`03` 讲 RPC、`04` 讲导演插件字段；本篇把「先做什么、怎么读、怎么写、怎么写坏后恢复」串成固定流程。
默认原则：**只读优先、写前过目、写完回读、当轮落盘**。任何会推进正文、改存档、改后续走向的调用，先把原文/完整队列给用户看，得到明确许可后再执行。

## 1. 每次开工的顺序

1. 连接：`$s = & "<Skill 目录>\scripts\dsht-connect.ps1"`，拿 `BaseUrl` 与 `Cookie`；端口每次随机，不要沿用上一轮端口。
2. 找会话：`POST /api/dsh-tavern/listSessions`；确认 `sessionId` 对应的卡与标题就是目标会话。
3. 看状态：`getSessionActivity { sessionId }` 看当前是否 `busy`、是否在生成/后台处理；不要在生成中硬写。
4. 读剧情：`getStoryTranscript { sessionId }` 取最近正文窗口；不要一上来就调 `getSession`（返回约 27 MB 的全量视图，只读正文用 transcript 足够）。
5. 按需读：`dsh-tavern-story-director/state { gameId }` 看 Guide 队列；`plot-compass:state { gameId }` 看剧情罗盘路线；`getChoices` / `getBodyEdit` 在对应任务前再按需调用。
6. 对照工作区：如果当前战役有 `_会话冒险/<卡片>/<会话>/AGENTS.md`、`memory.md`，先读「全局信息总结」再写，避免和既定事实打结。

## 2. 分析剧情

### 读什么

- 正文主入口：`POST /api/dsh-tavern/getStoryTranscript`，body `{ "sessionId": "<S>" }`
  - 路由内部会加 `storyTranscript: 1`，返回 `storyTranscript: { source, revision, from, to, messageCount, floorCount, floorOffset, messages[] }`
  - `messages[]` 每项：`absoluteIndex`（对应 `chat.messages` 下标）、`key`（`turn:<n>` 仅当 turn 唯一，否则 `index:<n>`）、`legacyTurn`（正整数 turn 或 null）、`floorNo`（第几条助手回复，1 起；用户行 null）、`messageUid`、`message`
  - `message` 里真正写文要用：`role`（`user` / `assistant`）、`turn`、`text`（优先）或 `displayText`、`greeting`、`tavernHidden`
  - 要往前翻页传 `historyFrom`（绝对消息下标，`>=0`）；**不要传 `limit` 当条数限制**，`getStoryTranscript` 的入参里没有这个筛选字段
- 辅助只读：
  - `getSessionActivity { sessionId }`：是否忙碌、最后运行态
  - `getChoices { sessionId, latest: true }`：候选选项（`candidates`）
  - `dsh-tavern-story-director/state { gameId: sessionId }`：当前 `queue.pending`、`queue.used`、`queue.afterTurn`
  - `plot-compass:state { gameId: sessionId }`：今期/中期/长期路线（若启用）
  - `storyAlignment { sessionId }`：怀疑存档与模型所见不一致时才查，正常不用每次跑

### 怎么分析

按下面顺序输出内部笔记，再给用户结论：

1. **场景锚点**：地点、时间、在场 NPC、上一条正文停在什么动作/情绪。
2. **最近事实**：最近 1–3 轮实际发生了什么；只写正文已发生的，不把旧 Guide、罗盘计划、未实现安排当既成事实。
3. **玩家最后决定**：玩家做了什么、说了什么、还有什么没回答；记住玩家才是决策者。
4. **悬置线索**：未解悬念、NPC 当前目的、外部压力、时间限制、物品/状态变化。
5. **与档案的差异**：对照会话 `AGENTS.md`，看哪些是新事实、哪些已过时、哪些需要补进总结。
6. **世界会怎么动**：只推演 NPC/环境/外部压力的反应，不替玩家选下一步。

### 容易读错的点

- `turn` 是原生轮号，失败重试会跳号；Guide 的消耗按「已保存回复数」算，不是按原生 turn 算。
- `floorNo` 是助手回复序号（含开场白），和 `turn` 不是一回事。
- `greeting` 是开场白，不占「已保存回复」的 Guide 消耗。
- 历史里可能有 `tavernHidden` 的隐藏行，分析时标注，不要把隐藏内容当玩家已知。
- 用户行通常是玩家原话，不要替玩家补心理、改台词、改决定。

## 3. 发送消息

### 四个通道，别混

| 目的 | 调用 | 参数 | 效果 | 注意 |
| --- | --- | --- | --- | --- |
| 只把文字放进输入框（不发） | 控制桥 `dsh-play-bridge/set-draft`，`mode:"set"` | `{ gameId, text, mode:"set" }` | 仅改渲染层草稿 | 目标会话必须在当前页面打开；以 `readBack.length` 为准 |
| 清空输入框草稿 | 控制桥 `set-draft`，`mode:"set"` + `text:""` | 同上 | 清空草稿 | 不会发送 |
| 填进输入框并排队发送 | 控制桥 `set-draft`，`mode:"submit"` | `{ gameId, text, mode:"submit" }` | 交给 DSHT 自己的发送队列，可能生成一轮 | 必须先得到用户明确许可；看 `readBack` 和后续正文 |
| 直接以玩家身份发送并生成 | RPC `sendPlayerInput` | `{ sessionId, text }` | 等价页面发送，会真跑一轮，返回 `{ requestId }` | 必须用户明确点头；生成中会被拒 |
| 只把玩家输入写进存档、不触发生成 | RPC `appendPlayerInput` | `{ sessionId, text, requestId }` | 留下一条待回复的玩家消息 | 同样改存档，必须先过目并获许可 |

### 发送流程

1. 先 `getSessionActivity` 确认不在生成；如果在生成，等完或问用户是否中断，不要连发。
2. 把**要发送的原文**贴给用户，得到明确「可以发/发」之类的许可。
3. 若只是让用户自己检查或编辑，用 `mode:"set"` 填草稿即可；只有用户明确同意发送才走 `mode:"submit"` 或 `sendPlayerInput`。
4. `submit` / `set-draft` 后看控制桥 `status` 的 recent ack：`ok:true` 还不够，确认 `readBack.length` 与文本长度一致；页面若没打开目标会话会假成功。
5. `sendPlayerInput` 后按 `requestId` / 新 turn 等待落盘，再用 `getStoryTranscript` 确认玩家消息和回复已出现；如果只是排队，不要因为暂时没出新正文就立刻重发。
6. 发送完成后按需更新会话档案；若走 `appendPlayerInput`，提醒用户输入已在存档中但尚未生成。

### 坑

- 正式档不要用 CLI 的 `play send` 等命令；CLI `play` 只适合 `test-<uuid>` 会话。
- `requestId` 是幂等键：同一个 id 不要配不同文本重复用，否则会报错或复用旧的请求。
- 玩家台词是用户的东西，不要替玩家编写或擅自改写；发之前保留用户原话。
- 控制桥队列在内存里，DSHT 重启即清空；`clear` 只清宿主队列，不动输入框已有文字。

## 4. 改写正文

默认只改**最新一轮助手正文**，目标是修文句/节奏/错别字/设定矛盾，不重新采样整轮。不要默认改玩家输入行；确实要改用户输入时必须单独说明影响并获明确许可。

### 流程

1. `getSessionActivity` 确认空闲；写作前把目标轮正文读出来。
2. `POST /api/dsh-tavern/getBodyEdit`，body `{ "sessionId": "<S>" }` 读最新助手正文；历史某行**必须带 `messageIndex`**（用 `getStoryTranscript` 里的 `absoluteIndex`），可同时带 `messageUid` 做行身份校验：
   - `{ sessionId, messageIndex: <absoluteIndex> }`
   - `{ sessionId, messageIndex: <absoluteIndex>, messageUid: "<messageUid>" }`
   - 读玩家输入用 `{ sessionId, messageIndex, role: "user" }`；只传 `messageUid` 不会进入历史行入口，会被当作最新行处理
3. 返回的 `edit` 大致含：`token`、`turn`、`parts[]`、以及历史行时的 `index/messageIndex/messageUid/revision`。先把 `token`、`turn`、原文 text 段全部存快照。
4. `parts` 里只改 `kind:"text"` 的段：
   - 取出 `texts = parts.filter(p => p.kind === "text").map(p => p.text)`
   - 保留原数量，逐段给新文本；不要减少/增加段数，不要在文本里塞 HTML
   - `kind:"html"` 的段原样保留，服务端会自己拼回去
5. 把修改后的完整文本（按 text 段顺序）给用户过目，得到明确许可。
6. 调 `POST /api/dsh-tavern/saveBodyEdit`：
   - 最新轮：`{ sessionId, token, texts }`
   - 历史行：**必须带上同一 `messageIndex`**（可同时带 `messageUid`）和 `role`（助手可省略/`assistant`，玩家行 `role:"user"`），否则可能按最新行处理
   - 返回 `queued:true` 表示当前仍在生成/结算、已排队延后生效；不要重复写，等空闲后重新读 `getBodyEdit` 核对
   - 返回「正文或会话已变化」说明 token 失效或行已改动：重新 `getBodyEdit` 取新 token 再改，不要拿旧 token 重试
7. 回读验证：再次 `getBodyEdit`（新 token）逐段对照修改后文本；最新轮可用 `storyAlignment` 看 `aligned:true`。可把新旧文本写入留档，不把全文塞进日志。

### 其他正文写入方式

- **`polishBody`**：调用模型做精修，需酒馆设置开启精修，或显式传 `allowDisabled:true`；可带 `guidance`。返回 `edits`、`view`，无改动时 `guidance` 可能是回退说明。会留下精修记录，`undoPolish` 只能在仍是最后一轮且之后没改过时撤销。属于生成型写操作，先过目并获许可。
- **`regenBody`**：重新采样最新回复，需要 `sessionId`、`chatId`、`guidance`、可选 `fresh`；会取消候选、清精修预审、消耗模型额度。能局部改就不要用它。
- **`saveBodyEdit`（玩家行）**：若该轮已被模型消费可能返回 `detached:true`，触发自动回退并把文本回填输入框（响应带 `composerText`）；风险高，非用户明确要求不要动玩家行。

### 改写边界

- 修改历史某轮只改该行正文，不会重跑后面的结算；如果改了事实性信息（物品、伤势、身份、已发生事件），要检查后续轮次是否与之冲突。
- 不要把「未发生」的 Guide/罗盘安排写成已发生事实。
- 回退/重生成会被侧边导演 `onTimelineChanged` 处理，改写前最好先看队列与路线状态。

## 5. 修改 Guide 队列

### 读当前队列

`POST /api/dsh-tavern/callPluginHandler`
`{ "name": "dsh-tavern-story-director/state", "args": { "gameId": "<S>" } }`

在返回的 `result.queue`（有些返回包装为 `result` 内字段）里看：

- `used`：已消耗条目数组，长度就是并发校验用的「已用条数」
- `pending`：当前待用队列字符串数组
- `afterTurn`：队列锚点轮次（由插件维护，不需要你写）

### 写队列

`POST /api/dsh-tavern/callPluginHandler`
`{ "name": "dsh-tavern-story-director/set-queue", "args": { "gameId": "<S>", "items": ["..."], "used": <当前 used 长度> } }`

- `items` 是**整份新的 pending 队列**（字符串数组），会整体替换旧 pending；想追加就把旧 `pending` 原样拼在前面，再在尾部加新条目；清空传 `items: []`
- `used` 是**数字**（已用条数），不是数组，不是 `afterTurn`；传错会报「正文已推进，请确认最新 Guide 队列后再保存」
- 上限：最多 24 条；每条 1–1600 字（建议 1–2 句、约 80 字内）；条目必须是纯字符串
- 内容过滤：含 `{{`、`<%`、`%>`、`@@`、`@INJECT`、`[GENERATE:`、`[RENDER:` 等模板/注入语法会被拒
- 生成中或导演正在处理时会拒：「请等当前正文保存后再修改 Guide 队列」「导演正在处理上一条操作」；先等空闲再重读重写
- 队列按「已保存的助手回复数」消耗，每轮只注入一条；开场白不计入；`used` 历史最多保留 48 条

### 推荐操作顺序

1. `state` 读 `pending` / `used` / `afterTurn`；先把旧队列完整快照到文件（带时间戳）。
2. 对照最新 `getStoryTranscript` 检查旧 `pending` 是否已经不适配玩家当前选择。
3. 构造完整 `items`：不改旧条目时原样保留，只改需要改的条目。
4. 把完整新队列和改动说明给用户过目，得到明确许可。
5. 重读一次 `state` 确认 `used` 没变，再 `set-queue` 传当前 `used` 长度；若报并发冲突，重新 `state` 后按最新 `used` 重来，不要盲目重试。
6. `state` 回读 `pending` 逐条核对；若生成中或 `used` 变化，说明队列已推进，重新确认后再写。

### Guide 内容铁律

1. 只写世界、NPC、环境、外部压力、时间推移；**不写玩家的选择、台词、心理决定**。
2. 每条只推进一个节拍，短而笼统，给正文模型留发挥空间；不要写分镜、镜头、具体台词、外貌/感官/心理描写要求或「描写……细节」。
3. 可以用条件式留退路（「若她先回诊所…」），不要锁死单一路线；玩家改道时未用条目不硬拽。
4. 不新造设定、不引入未在世界书/前文出现的名词；保持当前世界风格与题材边界。
5. 不写强制必死、强制救援、强制确认、安全兜底或替玩家做决定的句子。
6. 队列最多保持 1–3 条短方向，别把未来十轮全写成任务清单；剧情已推进或回退后先重读队列再改。

### 补充

- `send` 会触发侧边导演子代理跑一轮讨论（上限 180 秒、需要 `requestId` 和匹配当前 `conversationId`），**不是**触发正文生成；外部确定性地改队列直接用 `set-queue`。
- 侧边导演内部子代理工具 `get_guide` / `set_guide` 支持 append/insert/update/remove/replace，但那是子代理在 `send` 中使用的，外部控制请走 `state` + `set-queue`。
- `save-character` / `remove-character` 会同步写本局世界书非常驻条目，属于改设定；必须用户先确认，且先查现有档案与世界书避免重复。
- `reset` 会换导演对话并重置状态，不要顺手调用。

## 6. 写坏了怎么恢复

| 层面 | 恢复方式 | 要点 |
| --- | --- | --- |
| 单轮正文 | 重新 `getBodyEdit` 拿**新 token**，再用原 `texts` 调 `saveBodyEdit` 回灌 | 旧 token 写回会失败；历史行必须带原 `messageIndex`（可带 `messageUid`） |
| Guide 队列 | 用写入前的快照 `pending`，重新 `state` 取当前 `used`，再 `set-queue` 回灌 | `used` 必须传当前数字；不要照抄旧 `used` |
| 回退一轮 | `rollbackTurn { sessionId, chatId, expectedTurn }` | 破坏性，需用户明确许可；`chatId` 从会话视图取，`expectedTurn` 取当前正文 turn |
| 撤销回退 | `undoRollbackTurn { sessionId, chatId }` | 仅在需要且用户同意时 |
| 检查一致性 | `storyAlignment { sessionId }` | 只读诊断；发现漂移先停手，不要继续盲改 |

## 7. 收尾与落盘

每次写操作完成后立刻做：

1. `_logs/YYYY-MM-DD.md`：记时间、动作、参数摘要、回读结果、失败原因；不写 cookie、不贴大段正文。
2. 队列/正文快照：放 `_存档快照/`，命名带时间戳，能回灌。
3. 会话 `AGENTS.md` 的「全局信息总结」：场景结束、重大事件、长休、换地图、会话中断前更新；每 5–8 轮做一次详细摘要（地点/时间/NPC 目的/线索/物品/玩家关键选择/未解悬念），不要贴原文。
4. `memory.md`：只上提跨会话仍成立的裁定、固定 NPC、用户口味纠正。
5. 写操作未回读成功前，不要向用户宣称已生效；报错就如实说明当前状态与恢复路径。