# 陪玩控制桥（dsh-play-bridge）

给**外部 AI**（不在 DSHT 页面里跑的那个 AI）一个受控入口：把文字塞进当前会话的输入框，**默认只填不发**。

> 插件内自带一份接入知识包：`skill\dsht-play\`
> 外部 agent 拿到这个目录就能干活——连接脚本（自动找端口 + 签 cookie）、日常陪玩 SOP（读剧情分析、发送消息、改写正文、修改 Guide 队列）、控制桥用法、RPC 读写清单、导演插件队列、世界书与角色卡操作经验、工作区初始化脚本，全在里面。
>
> 第一次陪玩先看 `skill\dsht-play\references\07-陪玩操作SOP.md`：读剧情用 `getStoryTranscript`，发送消息先过目，改写正文走 `getBodyEdit → saveBodyEdit`，Guide 队列用 `state → set-queue`（`items` + 当前 `used` 数字）。
> 写世界书与角色卡前先看 `skill\dsht-play\references\06-DSHT操作经验.md`：世界书界面列表按 uid 升序（displayIndex 只管注入顺序）；角色卡 PNG 必须内嵌 `chara` + `ccv3` 两个 V3 数据块，封面 PNG 不能直接当角色卡。

## 它解决什么

DSHT 的输入框草稿存在渲染层 `localStorage`（键 `dsh.conversation.<sessionId>`），宿主 RPC 完全看不到，所以外部进程没法直接读写输入框。本插件在页面里放一个轮询器，用官方插件 API `tavernUi.setInput()` 把文字填进去。

## 宿主侧方法（走 `callPluginHandler`）

| 方法 | 参数 | 说明 |
| --- | --- | --- |
| `dsh-play-bridge/ping` | — | 连通性检查，返回版本 |
| `dsh-play-bridge/set-draft` | `gameId`、`text`、`mode?` | 入队。`mode` 默认 `set`（只填不发），可传 `submit`（填并排队发送）。`mode=set` 且 `text=''` = **清空输入框草稿** |
| `dsh-play-bridge/poll` | `gameId?` | 前端轮询用；不传 gameId 返回全部待处理 |
| `dsh-play-bridge/ack` | `id`、`ok`、`error?`、`readBack?` | 前端回执；失败 3 次或超 120 秒自动丢弃。`readBack` 是前端写完回读的草稿指纹 `{length,preview}` |
| `dsh-play-bridge/status` | `gameId?` | 看待处理与最近 10 条回执（回执里带 `readBack`） |
| `dsh-play-bridge/clear` | `gameId?` | 清空队列（不动输入框里的字） |

`gameId` 就是会话 ID（如 `session-253546d0-…`），与侧边导演的 `gameId` 同义。

## 前端侧行为

- 每 1.2 秒轮询一次（页面隐藏时 5 秒）。
- `mode=set` → `tavernUi.setInput({ gameId, text })`：只改输入框，不提交。
- `mode=submit` → `tavernUi.submitInput({ gameId, text })`：填入并**排队发送**（`submit("queue")`）。
- 会话没有在当前页面打开时，`setInput` 会抛「这一局没有在当前页面打开」，桥自动重试，最多 3 次。
- 写完会回读 `localStorage` 里的草稿（键 `dsh.conversation.<sessionId>`，只读），把 `{length,preview}` 放进 `ack`，用来证明「字确实进了输入框」，不用肉眼确认。

### 前端/宿主改动什么时候生效

- 新增整个插件文件夹：DSHT 运行时会被扫描器拾取并加载（无需重启）。
- **已加载插件改内容不热更新**：`lib/index.js` 与 `client.js` 都要重启 DSHT（前端至少 `Ctrl+R`；宿主必须重启进程）。实测 `Create .tavern-disabled → 删除` 触发重新装载的尝试**无效**，插件仍跑旧模块。

## 安装与生效

- 目录：`E:\MyWorkSpace\.dsh\profile-data\tavern\data\plugins\dsh-play-bridge`
- DSHT 启动时扫描 `data/plugins` 下每个含 `package.json` 的文件夹，自动生成 `.tavern-entry.mjs` 并写进 `cordis.patch.yml`。**新增/删除插件只需要增删文件夹，重启 DSHT 生效。**
- 停用：在文件夹里放一个 `.tavern-disabled` 文件。

## 内置 LLM 模型桥（v0.4.0+）

插件内置一个 OpenAI 兼容 HTTP 服务 `lib/llm-server.js`，让 DSHT 可以把「外部 Agent」配置成一个可用模型：DSHT 发请求 → 模型桥落盘为可读文本 → 外部 Agent 读取并交回正文 → 模型桥按 OpenAI 协议返回（SSE 流式 / 非流式 JSON 都支持）。

### 启用与配置

1. **启动插件**：模型桥随 `dsh-play-bridge` 自动启动（`DSH_PLAY_BRIDGE_LLM_AUTOSTART=0` 可关闭）；改动插件或 DSHT 配置后需**重启 DSHT**。
2. **在 DSHT 增加模型提供商**：编辑 `<DSH_HOME>/profiles/tavern/cordis.patch.yml`（本机 `E:\MyWorkSpace\.dsh\profiles\tavern\cordis.patch.yml`），在 `llm-pi-ai.config.providers` 下加入：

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

3. **填写占位 API Key**：在 `<DSH_HOME>/.credentials.yaml` 的 `refs` 写入 `DSH_PLAY_BRIDGE_LLM_API_KEY: sk-dsh-play-bridge-local`（模型桥不校验 Key，有值即可）。
4. **在 DSHT 里选择**：提供商「陪玩控制桥 · 外部 Agent」，模型「外部 Agent（模型桥）」。

也可以不进 DSHT，在插件目录执行 `npm run llm-server`（或 `node lib/llm-server.js`）独立运行模型桥。

默认地址与参数：

- Base URL：`http://127.0.0.1:17890/v1`
- 模型：`dsh-external-agent`
- 等待回复超时：`300000` ms（5 分钟）
- 数据目录：`<DSH_HOME>/profile-data/tavern/data/plugin-data/dsh-play-bridge/llm-bridge`（可用 `DSH_PLAY_BRIDGE_LLM_DATA` 或 `-DataDir` 覆盖）
- 环境变量覆盖：`DSH_PLAY_BRIDGE_LLM_HOST`、`DSH_PLAY_BRIDGE_LLM_PORT`、`DSH_PLAY_BRIDGE_LLM_MODEL`、`DSH_PLAY_BRIDGE_LLM_TIMEOUT_MS`、`DSH_PLAY_BRIDGE_LLM_DATA`、`DSH_PLAY_BRIDGE_LLM_AUTOSTART`

### 外部 Agent 怎么接

1. 长轮询等 DSHT 的请求：`GET http://127.0.0.1:17890/v1/bridge/wait?timeoutMs=60000`
2. 读请求文本：返回的 `request.id` 对应 `requests/<id>.txt`；也可直接读 `requests/latest.txt`，或 `GET /v1/bridge/requests/:id` 取 `requestText`
3. 把回复正文交回（二选一）：
   - HTTP：`POST /v1/bridge/requests/<id>/reply`，JSON `{"content":"回复正文"}`（或 `Content-Type: text/plain` 直接传正文）
   - 文件：把 UTF-8 正文写入 `replies/<id>.txt`（服务每 350ms 轮询，消费后移入 `replies/used/`）

PowerShell 最小示例：

```powershell
$r = Invoke-RestMethod 'http://127.0.0.1:17890/v1/bridge/wait?timeoutMs=60000'
if ($r.request) {
  $id = $r.request.id
  (Invoke-RestMethod "http://127.0.0.1:17890/v1/bridge/requests/$id").requestText
  Invoke-RestMethod "http://127.0.0.1:17890/v1/bridge/requests/$id/reply" -Method Post `
    -ContentType 'application/json; charset=utf-8' `
    -Body (@{ content = '你的回复正文' } | ConvertTo-Json)
}
```

数据文件：

- `requests/latest.txt`、`requests/<id>.txt`、`requests/pending.txt`
- `replies/<id>.txt`、`replies/used/`
- `responses/<id>.txt`、`responses/<id>.json`；超时后才到的回复存 `<id>.late.txt`

常用接口与宿主方法：

- 外部 Agent 接口：`GET /v1/bridge/status`、`GET /v1/bridge/requests?status=&limit=`、`GET /v1/bridge/requests/:id`、`POST /v1/bridge/requests/:id/reply`、`POST /v1/bridge/reply`、`GET /v1/bridge/wait?timeoutMs=`
- 宿主方法（`callPluginHandler`）：`llm-status`、`llm-start`、`llm-stop`、`llm-requests`、`llm-read`、`llm-reply`
- 未实现的 tools 只在请求文本中记录摘要，不执行；直接返回普通 assistant 文本即可被 DSHT 正常写入回复
- 只监听 `127.0.0.1`，不校验 API Key；默认数据不在仓库内

完整接口、错误处理、超时与迟到回复规则见 `skill/dsht-play/references/08-外部Agent模型桥.md`。

## 边界

- 不读写存档、不解析 `chat.sqlite`、不改 `tavern-plugin` 任何文件。
- `submit` 也只是把消息排进发送队列，是否真发仍受玩家与 DSHT 自身规则控制。
- 队列在宿主内存里，DSHT 重启即清空。
- 模型桥只监听本机回环地址，不校验 API Key；默认数据在 `plugin-data/dsh-play-bridge/llm-bridge`（不在仓库内）。

## 自测

```powershell
npm test              # = node test/bridge.test.mjs（25 项）+ node test/llm-server.test.mjs（42 项），离线跑，不连 DSHT
npm run check         # node --check lib/index.js + lib/llm-server.js + client.js
```

CI：`.github/workflows/ci.yml` 在 push / PR 时跑同一套检查（Node 18 / 20 / 22 三档）。

实测记录（2026-12-14）：页面刷新后前端轮询器生效，向 `session-253546d0-…` 连投三条 `set` 指令全部 `ok:true`，输入框可见文字。

## 已知坑

- `sweep()` 里曾误用未定义变量 `gameId`（应为循环变量），只要队列非空就会抛错；已修，并加了「清空后不抛错」的回归断言。
- 对**未在当前页面打开**的会话调 `setInput` 不会报错（`sessions.scope()` 仍返回 scope），表现为「ack 成功但界面没反应」。判断成败要看 `readBack` 的 `length`。

## 许可

MIT，见 `LICENSE`。