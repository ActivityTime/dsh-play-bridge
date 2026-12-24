# 06 DSHT 操作经验（实战避坑）

这篇记录外部 AI 操作 DSHT 时踩过的坑与验证过的做法，重点是**资源侧**：世界书、角色卡、导出接口与写入前后校验。正文侧的日常陪玩操作（读剧情分析、发送消息、改写正文、修改 Guide 队列、回退恢复）见 `07-陪玩操作SOP.md`。

## 1. 鉴权与运行状态

- Web 端口每次启动随机；`dsh-web-cookie.ps1` 依赖运行中的 `DSH NEXT` 进程和返回 401 的监听端口自签 cookie
- 脚本要赋值接收：`$s = & "<路径>\dsht-web-cookie.ps1"`，不要只点源
- 脚本报「未找到需要鉴权的 Web 端口」时，先确认 DSHT 是否在运行；`dsh-tavern status`、进程列表、本地监听端口都查一遍，不要沿用上一轮的端口
- DSHT 未运行时 RPC / `card-export` 都不可用；不要在文档里假装已经走接口写入，离线处理只能作为临时方案并明确标注

## 2. 世界书（standalone）写入边界

- 读：`POST /api/dsh-tavern/getWorldBook`，`source: { kind: 'standalone', path: 'worldbooks/<文件名>.json' }`
- 写：`POST /api/dsh-tavern/updateWorldBook`，`update.operations` 支持 `update` / `add` / `delete`
- 独立世界书的条目 ref 是 `entry:<uid>`；`update` 只接受 `WORLD_BOOK_PATCH_FIELDS` 里的字段，`extensions` 不在列表里，传了也不会生效
- 单独 patch `displayIndex` 会写顶层 `displayIndex`；`channel`、`helperExtra` 才会触发 `extensions` 写入
- `add` 适合新增条目；未传 `uid` 时分配器按当前已用编号顺序分配。重建全部条目时，先备份，再用 `delete` + 按目标顺序 `add`

## 3. 世界书界面顺序：uid 决定，displayIndex 不决定

- DSHT 的 `getWorldBook` 视图按 `entries` 对象的键序生成；数字型 `uid` 在 JS 对象里始终按数值升序枚举
- 因此**管理界面列表顺序 = uid 升序**，不是 `displayIndex` 顺序，也不是 JSON 文件里的书写顺序
- `displayIndex` / `order` 影响的是 prompt 注入顺序（`worldbook-prompt-order.js` / `worldbook-prompt-layout.js`），不要拿它当界面排序
- 要改界面顺序，只能重建条目并重编号 `uid` 为 0..N 的目标顺序；重建前从 `getWorldBook` 取全字段，重建后回读 `view.entries` 核对顺序、条数、启用状态
- 重编号会改变 `entry:<uid>` 引用，但条目标题不变时正文里的中文条目名交叉引用不受影响；依赖 uid 的本地笔记要同步更新
- 条目命名建议保留稳定编号与类别前缀（如 `<3位编号> <类别>: <标题>`），编号负责分组，类别前缀负责让 LLM 看懂条目用途；不要让编号替代类别词

## 4. 角色卡资源与 V3 导出

- DSHT 运行时 `resources/cards/<卡名>.json` 是包装结构：`{ kind, version, raw, meta }`
- `raw` 就是标准 SillyTavern V3 卡：`{ spec: 'chara_card_v3', spec_version: '3.0', data: { ... } }`
- `dsh-tavern card export <card> --out <file.json>` **只导出 V3 JSON**；`card --help` 没有 png 选项
- `updateCard` 改卡面前先备份、写入后 `getCard` 回读；卡片工作副本以 DSHT 内为准，本地副本只做备份与导出

## 5. 角色卡 PNG 必须内嵌数据

- 封面 PNG 不是角色卡 PNG：只拷封面像素进去，导入端识别不到卡数据
- 标准卡 PNG 需要两个 `tEXt` 块：`chara`（兼容旧工具）与 `ccv3`（SillyTavern 优先读），内容都是当前 V3 JSON 的紧凑字符串再 base64
- 在线导出走 HTTP 路由（不是 RPC）：
  `GET /api/dsh-tavern/card-export?path=cards/<卡名>.json&format=png`，带 cookie
- 该路由调用 `exportCardFile(..., format='png')` → `exportCardPng`：读当前卡封面像素，去掉旧文本块，写入新的 `chara` + `ccv3`，保留 `IEND`
- 没有封面会报「人物卡还没有封面」，要先用 `setCardCover` 配封面；`setCardCover` 参数平铺为 `{ path, image }`，`image` 是不带 data URL 前缀的 base64
- DSHT 未运行但必须离线出图时，可以只读复用 `tavern-plugin/lib/domain/card-assets.js` 导出的 `pngCardTextChunk` 与 `pngWithTextChunks`；这与 DSHT 导出实现一致，不要修改运行时本体
- 导出后校验：PNG 签名正确，`chara` 与 `ccv3` 都能 base64 解码并解析出 `spec = chara_card_v3`、`spec_version = 3.0`、对应 `data.name`

## 6. 其他写入与回读习惯

- `setWorldBookBindings` 回执逐本列表在 `binding.books`；`getCard` 用 `{ path }`；`setCardCover` 参数平铺顶层
- 世界书接口和卡接口写之前先备份原 JSON；写完回读核对：条数、启用状态、关键字段、禁用词/多余标点（按项目要求）
- 回读发现顺序或字段不对时，先看接口实现与视图生成逻辑，不要继续盲改字段
- 操作日志、说明文档与 memory 当轮写；推送前再确认远程回读 commit 与本地一致

## 7. 世界书条目新增与字段核对

- 独立世界书的 `entries` 是 `uid -> 条目` 字典；`ref` 用 `entry:<uid>`，不是数组下标
- `add` 未指定 uid 时追加最大 uid 之后；新增前先备份，写入后回读磁盘原始 JSON 核对
- 常用写入字段：`comment` / `content` / `primaryKeys` / `secondaryKeys` / `enabled` / `constant` / `selective` / `order` / `position` / `depth` / `role` / `probability` / `probabilityEnabled`
- 磁盘原生字段是 `key` / `keysecondary` / `disable`（false=启用）/ `order` / `useProbability`；MCP/视图回读可能把新增条目的 `keys:` / `order:` 显示为空，以磁盘原始 JSON 与 `getWorldBook` 投影为准
- 新条目首行用 `【类型·名称】`，正文自包含，关键词尽量都在正文出现；跨条引用写具体条目名，并同步 Readme 索引与顶层 description
- `selective` 曾有自动变 true 的历史坑：payload 显式写 `false` 并回读确认；不确定字段时先只读回读，不要连发写入

## 8. 触发词与索引设计（先分角度，不是通用规范）

- 先判断这本世界书的使用方式：是**通用挂载型**（挂到多个角色卡/多个世界），还是**角色卡/场景专属型**（只服务某张卡、某一场场景或某个固定世界）
- **通用挂载型（如《Luna世界书10_银梦界》）**：核心目标是**防误触**，几乎不应在其他冒险中触发
  - 用 `0: Readme: <世界名>` 总纲条目做唯一入口与索引，触发词只保留世界专名
  - 索引正文列出本册条目目录与检索项，让 LLM 看到索引后利用 DSHT 世界书查询按场景查具体条目
  - 其他条目触发词收紧为世界专有名词或术语，删掉 `学园`、`斗技场`、`星港`、`废土`、`复活`、`噩梦`、`杀戮`、`后台`、`多元宇宙` 等高频场景词及参考作品名，避免在其他世界整套误触
  - 仅跨世界借用类条目可保留机制词，便于在目标世界直接命中
  - 验证：普通场景词抽测 0 命中；单独世界名仅命中 0 号索引；世界专属术语只命中对应条目；跨世界召唤词仅命中对应召唤条目
- **角色卡/场景专属型（单卡内嵌世界书、单场景或单世界资料）**：核心目标是**场景敏感、稳定命中**，不要像通用挂载型那样刻意压到只剩世界名
  - 触发词围绕角色名/别名、地点/设施、组织/势力、物品/装备、事件/术语、身份称呼及该卡常见场景动作来设计
  - 该卡高频出现且指向明确的场景词、别称、行为短语可以保留，让对应设定在目标场景稳定触发
  - 只需避免无意义的日常泛词，不要机械套用通用挂载型的「只留专名」或跨世界删词表
  - 若用索引条目，入口与索引触发按该卡实际使用方式设计（常驻索引或场景词命中均可）；以实际场景抽测确认目标场景命中、不相干场景不乱入
- 索引驱动靠 Readme 索引与查询即可，不要为此擅自启用 `recursiveScanning` 或改 `constant` / `selective` / `scanDepth` 等条目属性
- 把通用挂载型的全面防误触套到角色卡/场景专属型，会导致角色设定该触发时不触发；把后者的场景词套到通用挂载型，会导致其他世界误入整套规则

## 9. 条目命名与分组索引

- 3 位编号只负责分组，类别前缀必须留在编号后，条目名统一为 `<3位编号> <类别>: <标题>`（如 `000 Readme: ...`、`001 Rule: ...`）；不要让编号挤掉类别词
- 地点索引单独成条（如 `000 Guide: 现实稳定区`），不要塞进基础规则 Readme 正文展开；基础规则 Readme 只保留一行目录指向该条，地点子条目由对应地点的 Readme 资料索引承担，并按 `001 / 002 / 003…` 续编
- 改条目名后同步更新 Readme 目录、条目内交叉引用、角色卡引用与留档；项目要求 0 个中文句号时，回读统计确认

## 10. 叙事可读性、去重与题材边界

- 叙事 AI 看到的是条目名、正文与关键词，看不到文件名、文件树和「01—09 号世界书」这类编号；不要把「绑定/内嵌/触发词/场景卡/本卡」等维护记录写进卡面或条目
- `以《XX 世界书》为准`、`详见『某条』`、`细则见『某条』` 是可检索的交叉引用，不是冗余，去重时不要删
- 卡面字段与内嵌世界书按职责分层：卡面只留定位与独有演出职责，细则只在一处写，其余位置用摘要或交叉引用；常驻总纲可保留一句核心规则摘要防止细则未触发
- 场景卡/场域卡定位为故事基调与表现方式，不一定是某个角色；不要写固定人形角色或人格化旁白，`personality` 可留空，用光影、星纹、铭文、投影、回放等场景接口呈现信息
- 场景需要驻场 AI 或运营角色时，写成场景卡世界书里的一个条目（非常驻、关键词触发），并补总纲索引与 creator_notes，不要另建独立角色卡
- 不在卡面、世界书、提示词或留档里写限制性条款、安全兜底、强制确认、自动救援或必死约束；用户明令禁止时，连历史备份、脚本、回执、说明、memory、日志一起清查，记录只泛指不复述旧句
- 用户手改过的命名、精简条目与语言调整不要覆盖；去重后复查索引是否断链

## 11. 插件排错小抄

- 插件 handler 名字按实际注册前缀填：例如 `bubble-lite:config`，不要写成 `dsh-bubble-lite/config`，否则报 `TAVERN_PLUGIN_NOT_FOUND`
- 气泡/前端渲染异常先查最新会话、宿主配置状态与桌面日志 `E:\MyWorkSpace\.dsh\logs\desktop-next-YYYY-MM-DD.0.jsonl`，重点看渲染进程 OOM、connection lost、插件状态未知；渲染进程重载会清空插件内存状态
- 已加载插件改文件不热更新：宿主逻辑要重启 DSHT，客户端至少刷新页面；`.tavern-disabled` 开关触发重载的尝试无效
- 插件临时注册世界书条目并设冷却时，冷却期应完全移出条目池而不是只清空关键词，否则会触发世界书快照变更提示并让前台反复读世界书
- 调试系统交互时优先只读：`listSessions` → `getSession` → 插件状态/日志，确认故障链后再动文件；不要修改 `tavern-plugin` 运行时本体