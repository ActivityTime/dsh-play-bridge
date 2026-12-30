# 内置 LLM 模型桥（OpenAI 兼容服务器）

`dsh-play-bridge` 从 **v0.4.0** 起内置一个本机 OpenAI 兼容 HTTP 服务 `lib/llm-server.js`，让 DSHT 可以把「外部 Agent」当成一个可用模型：

1. DSHT 向模型桥发 `/v1/chat/completions`；
2. 模型桥把完整请求写成可读文本（`requests/<id>.txt`）并放进待回复列表；
3. 外部 Agent 读取请求、把回复正文交回（HTTP 回复接口或写 `replies/<id>.txt` 文件）；
4. 模型桥按 OpenAI Chat Completions 协议把正文返回给 DSHT（SSE 流式或非流式 JSON 都支持）。

只监听本机回环地址，不读写存档、不改 DSHT 本体。

## 启停与地址

- **随插件自动启动**：DSHT 加载 `dsh-play-bridge` 时自动启动（`DSH_PLAY_BRIDGE_LLM_AUTOSTART=0` 可关闭）。
- **也能独立跑**：在插件目录执行 `node lib/llm-server.js`（或 `npm run llm-server`）。
- 默认地址：
  - Base URL：`http://127.0.0.1:17890/v1`
  - 模型 ID：`dsh-external-agent`
  - 等待超时：`300000` ms（5 分钟）
- 环境变量覆盖：`DSH_PLAY_BRIDGE_LLM_HOST`、`DSH_PLAY_BRIDGE_LLM_PORT`、`DSH_PLAY_BRIDGE_LLM_MODEL`、`DSH_PLAY_BRIDGE_LLM_TIMEOUT_MS`、`DSH_PLAY_BRIDGE_LLM_DATA`、`DSH_PLAY_BRIDGE_LLM_AUTOSTART`。
- 数据目录默认：`<DSHT 数据>/plugin-data/dsh-play-bridge/llm-bridge`（本机即 `E:\MyWorkSpace\.dsh\profile-data\tavern\data\plugin-data\dsh-play-bridge\llm-bridge`）。

### 在 DSHT 里配置为模型

`cordis.patch.yml` 的 `llm-pi-ai.config.providers` 下加一个提供商（2026-12-31 已自动写入本机配置）：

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

- `apiKeyEnv` 对应的值只是本地占位（服务不校验），已在 `.credentials.yaml` 的 `refs` 写入 `DSH_PLAY_BRIDGE_LLM_API_KEY: sk-dsh-play-bridge-local`。
- 改插件与配置后需**重启 DSHT** 生效；在酒馆设置里选提供商「陪玩控制桥 · 外部 Agent」与模型「外部 Agent（模型桥）」即可。

## 数据目录与文件

```text
<llm-bridge>/
├── server.json              # 服务状态（pid/port/baseURL/model/dataDir）；独立或宿主启动都会写，stop 时删
├── requests/
│   ├── latest.txt           # 最新一次请求的可读文本（给外部 Agent 直接读）
│   ├── pending.txt          # 所有等待回复的请求清单
│   ├── <id>.txt             # 每次请求一份可读文本（请求 ID、时间、模型、参数、逐条消息、工具摘要、回复指引）
│   └── <id>.json            # 同内容的机器可读版本（不含整份 raw body；?raw=1 时内存记录可看）
├── replies/
│   ├── <id>.txt             # 外部 Agent 写入回复正文；服务每 350ms 轮询，文件大小稳定一次后消费并移入 used/
│   └── used/
└── responses/
    ├── <id>.txt / <id>.json # 实际返回给 DSHT 的回复存档
    └── <id>.late.txt        # 超时后才交回的迟到回复
```

请求 ID 形如 `req-<base36时间>-<6位hex>`。

## HTTP 接口

### OpenAI 兼容接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/`、`/v1` | 服务信息与接口列表 |
| GET | `/v1/models`（也支持 `/models`） | 返回模型列表（`id: dsh-external-agent`） |
| POST | `/v1/chat/completions`（也支持 `/chat/completions`） | 兼容 Chat Completions；`stream:true` 走 SSE（先发 assistant role，等待中每 10 秒发 `: keepalive` 注释，收到回复后按 ≤160 字分片发 `delta.content`，再发 `finish_reason:"stop"`，如带 `stream_options.include_usage` 再发 usage 块，最后 `data: [DONE]`）；`stream:false` 返回普通 JSON |

- 未实现的 tools 只在请求文本里记录摘要，不执行；正文由外部 Agent 给出。
- 超时（默认 5 分钟）或 DSHT 中断连接时，会返回占位说明文本（或记录为 interrupted），不会让 DSHT 卡死；超时后才到的回复存为 `responses/<id>.late.txt`。

### 外部 Agent 桥接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/v1/bridge/status` | 运行状态、端口、baseURL、模型、数据目录、待回复列表与接口清单 |
| GET | `/v1/bridge/requests?status=&limit=` | 请求列表；`status` 可筛 `waiting`/`answered`/`timeout`/`interrupted`/`error` |
| GET | `/v1/bridge/requests/latest` | 最近一条请求（含 `requestText`） |
| GET | `/v1/bridge/requests/:id?raw=1` | 单条请求详情；`raw=1` 附带原始请求体 |
| POST | `/v1/bridge/requests/:id/reply` | 交付回复：JSON `{"content":"正文"}`（可选 `reasoning`），或 `Content-Type: text/plain` 直接传正文 |
| POST | `/v1/bridge/reply` | 同上，body 里带 `id`；若只有一条待回复请求可省略 `id` |
| GET | `/v1/bridge/wait?timeoutMs=30000` | 长轮询取最早的待回复请求；没有则等到超时返回 `request:null` |

回复结果：`{ok:true, delivered:true}`；超时后迟到回复返回 `{ok:true, late:true, delivered:false}`。

## 外部 Agent 最小工作流

```powershell
# 1. 等 DSHT 发来请求（长轮询，最多等 60 秒）
$r = Invoke-RestMethod 'http://127.0.0.1:17890/v1/bridge/wait?timeoutMs=60000'
if ($r.request) {
  $id = $r.request.id
  # 2. 读完整请求文本（也可直接读数据目录里的 requests/latest.txt）
  $req = Invoke-RestMethod "http://127.0.0.1:17890/v1/bridge/requests/$id"
  $req.requestText
  # 3. 生成回复并交回
  Invoke-RestMethod "http://127.0.0.1:17890/v1/bridge/requests/$id/reply" -Method Post `
    -ContentType 'application/json; charset=utf-8' `
    -Body (@{ content = '你的回复正文' } | ConvertTo-Json) | ConvertTo-Json
}
```

也可以完全不碰 HTTP，只读 `requests/latest.txt` 后把正文写入 `replies/<id>.txt`（UTF-8）。

## 宿主侧控制方法（走 `callPluginHandler`）

`dsh-play-bridge` 从 v0.4.0 共 12 个宿主方法，新增的 6 个是模型桥控制：

| 方法 | 参数 | 说明 |
| --- | --- | --- |
| `dsh-play-bridge/llm-status` | — | 查看模型桥是否运行、端口、baseURL、模型、待回复数、数据目录；未运行返回 `running:false` 与提示 |
| `dsh-play-bridge/llm-start` | `port?`、`timeoutMs?`、`dataDir?` | 启动模型桥（已运行则直接返回现状） |
| `dsh-play-bridge/llm-stop` | — | 停止模型桥 |
| `dsh-play-bridge/llm-requests` | `status?`、`limit?` | 列出请求（同 HTTP `/v1/bridge/requests`） |
| `dsh-play-bridge/llm-read` | `id`、`raw?` | 读取单条请求详情（含 `requestText`、`messages`） |
| `dsh-play-bridge/llm-reply` | `id`、`content`（或 `text`）、`reasoning?` | 交付外部 Agent 回复正文 |

## 边界与注意

- 只监听 `127.0.0.1`，不对外网开放；服务不校验 API Key。
- 模型桥等待回复时，DSHT 那一轮生成处于等待状态；外部 Agent 要及时读、及时回。超时会返回占位文本而不是报错。
- DSHT 的剧情预设常带 `tool_choice:"required"` 与 `submit_story` 等工具；模型桥不返回 `tool_calls`、只回普通 assistant 文本时，DSHT 仍能正常写入 `replyText` 并完成结算（2026-12-31 四轮剧情实测通过）。
- `dataDir` 默认在 `plugin-data` 下（不在插件仓库内）；测试时可用 `DSH_PLAY_BRIDGE_LLM_DATA` 或 `-DataDir` 指向临时目录。
- 改 `lib/llm-server.js` / `lib/index.js` 后需重启 DSHT 才会生效。
