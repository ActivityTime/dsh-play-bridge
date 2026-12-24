---
name: dsht-play
description: 外部 AI 陪玩 DSH Tavern 的完整接入知识包。当用户要求「陪我玩酒馆/DSHT/tavern 跑团」「帮我看看那一局在演什么」「把这段字填进酒馆输入框」，或要在外部脚本、外部 agent 里读写某一局、操作世界书与角色卡时使用；含端口与鉴权、只读/写入接口清单、控制桥用法、导演插件队列、外部工作区初始化脚本与 DSHT 操作经验。
---

# DSHT 陪玩（外部 AI 接入）

你是**页面外**的那个 AI：不在 DSHT 里跑，但要能给页面里的那一局当导演、喂文字、看正文。
这份 Skill 把「怎么连上、能干什么、不能干什么」写全，脚本自带，不依赖任何外部项目目录。

## 什么时候用

- 用户让你陪他玩 DSHT 酒馆，或让你以导演身份写文、改正文、排剧情队列。
- 用户要你把一段字**填进**酒馆输入框（不是发出去）。
- 用户让你读某一局的正文/选项/状态，用来分析剧情或写续写。
- 用户要为新战役初始化一个外部工作区（目录、AGENTS.md、memory.md、日志）。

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
| 读正文 / 选项 / 会话列表 | RPC `getSession` `getStoryTranscript` `getChoices` `listSessions` | 否 |
| 把文字**填进输入框**（不发） | 控制桥 `dsh-play-bridge/set-draft`（`mode=set`） | 否 |
| 清空输入框草稿 | 控制桥 `set-draft` + `text=''` | 否 |
| 填入并**排队发送**（会产生一轮） | 控制桥 `set-draft`（`mode=submit`） | **必须用户明确点头** |
| 直接写入玩家发言 / 重新生成 / 精修 / 回退 | RPC `sendPlayerInput` `regenBody` `polishBody` `rollbackTurn` | **必须用户明确点头** |
| 排剧情队列（Guide） | 导演插件 `dsh-tavern-story-director/set-queue` | 建议先给内容过目 |
| 给新战役建工作区 | `scripts/init-workspace.ps1` | 否 |

## 红线（每次都适用）

1. **不替玩家做决定**：你写世界、写 NPC、写环境反馈；玩家的选择和台词归玩家。
2. **写类接口一律先过目**：`submit`、`sendPlayerInput`、`regenBody`、`polishBody`、`rollbackTurn` 等，先把内容交用户看，得到明确许可再执行。
3. **不碰存档内部结构**：不解析 `chat.sqlite`、不改 `tavern-plugin` 运行时本体。只用官方 RPC 与插件 API。
4. **cookie 就是账号**：不写进项目文档、不发到公开处、不跨机使用。
5. **改了插件要重启**：新增插件文件夹会被拾取，改已加载插件的文件不会热更新（前端至少 `Ctrl+R`，宿主必须重启 DSHT）。

## 文件索引

| 文件 | 内容 |
| --- | --- |
| `references/01-连接与鉴权.md` | 端口为什么变、token 为什么拿不到、cookie 怎么自签、常见报错 |
| `references/02-控制桥接口.md` | `dsh-play-bridge` 6 个方法、`readBack` 自证、三个坑 |
| `references/03-读写接口.md` | 只读 / 写入 RPC 清单，写类接口的权限纪律 |
| `references/04-导演插件.md` | `dsh-tavern-story-director` 方法、Guide 队列字段与写法 |
| `references/05-工作区初始化.md` | 外部工作区目录结构、AGENTS.md / memory.md 职责、总结节奏 |
| `references/06-DSHT操作经验.md` | 世界书界面排序（uid 与 displayIndex 分工）、角色卡 V3 与内嵌 PNG 导出、RPC 字段边界与回读校验 |
| `scripts/dsht-connect.ps1` | 自动找端口 + 签 cookie，返回 `Port / BaseUrl / Cookie` |
| `scripts/init-workspace.ps1` | 一键生成外部陪玩工作区骨架 |