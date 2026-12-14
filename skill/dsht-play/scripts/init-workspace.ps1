# init-workspace.ps1 —— 初始化「外部 AI 陪玩」工作区骨架
# 用法：
#   & .\init-workspace.ps1 -Root 'D:\MyCampaigns\后启示录' -Campaign '某处不知名的后启示录' -Card 'Luna测试角色卡'
# 行为：创建目录骨架与模板文件；已存在的文件不覆盖，只补缺失的。
param(
  [Parameter(Mandatory = $true)][string]$Root,
  [Parameter(Mandatory = $true)][string]$Campaign,
  [string]$Card = '默认角色卡',
  [string]$PlayerName = '露娜',
  [switch]$Force
)

$utf8 = [Text.UTF8Encoding]::new($false)
function Write-New {
  param([string]$Path, [string]$Content)
  if ((Test-Path -LiteralPath $Path) -and -not $Force) { Write-Host "跳过（已存在）：$Path"; return }
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  [IO.File]::WriteAllText($Path, $Content, $utf8)
  Write-Host "写入：$Path"
}

$dirs = @(
  '', '_会话冒险', "_会话冒险\$Card", "_会话冒险\$Card\$Campaign",
  '_灵感池', '_模板', '_跑团工具', '_logs', '_存档快照'
)
foreach ($d in $dirs) {
  $p = if ($d) { Join-Path $Root $d } else { $Root }
  if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
}

$today = Get-Date -Format 'yyyy-MM-dd'

Write-New (Join-Path $Root 'AGENTS.md') @"
# AGENTS.md —— $Campaign 陪玩约定

## 角色分工
- 玩家（$PlayerName）是唯一控制者与绝对主角：**不替她做决定、不替她说话、不写她的内心结论**。
- AI 是 GM：演所有 NPC、守世界观、给环境反馈；只在方向性节点给编号选项。

## 叙事口味
- 风格：（待填，例如：二次元中二风）
- 描写重点：外貌、服饰、肢体、环境细节；战斗要写招式/法术的**名称**。
- 尺度：（待填）

## 铁律
1. 写剧情前先检索本工作区的设定文件，不凭记忆硬写。
2. 不新增未确认的设定；必须新增时标「待确认」。
3. 招式/技能用 DND/PF 或本世界的正式名称，禁止模糊带过。
4. 每 5–8 轮写一次全局摘要（地点/时间/在场 NPC/悬念/关键选择）。
5. 每个操作当轮落盘到 `_logs/`，不攒。

## re-grounding 指针
- 连接脚本：`dsht-connect.ps1`（见 dsht-play Skill）
- 当前会话 ID：（待填 `session-...`）
- 输入框写入：`dsh-play-bridge/set-draft`（默认只填不发）
- 上次停在哪：（待填）
"@

Write-New (Join-Path $Root 'memory.md') @"
# memory.md —— 长期记忆

## 一、基调
（一句话概括这个战役的气质）

## 二、卡片与会话索引
| 角色卡 | 战役 | 会话 ID | 备注 |
| --- | --- | --- | --- |
| $Card | $Campaign | （待填） | |

## 三、世界观与规则裁定
- （只记已确认的裁定，注明来源：用户 / 原作 / 推定）

## 四、固定 NPC
| 名字 | 身份 | 目的 | 与玩家关系 |
| --- | --- | --- | --- |

## 五、用户口味与纠正记录
- （记「纠正」：我说错什么、正确是什么、什么时候）

## 六、目录与档案约定
- 日志：`_logs/`；快照：`_存档快照/`；脚本：`_跑团工具/`

## 七、接口与工具要点
- 连接：cookie 自签（端口随机、token 不落盘）
- 控制桥：`set-draft` 只填不发；`submit` 与 `sendPlayerInput` 需用户点头

> 最后更新：$today
"@

Write-New (Join-Path $Root "_会话冒险\$Card\$Campaign\AGENTS.md") @"
# $Campaign —— 战役页

## 当前进度
- 轮次：（待填）
- 地点 / 时间：（待填）
- 在场 NPC：（待填）

## 剧情锚点
（上一幕停在哪一句、玩家的未决选择）

## 本战役特殊约定
（卡的能力、世界规则差异、禁忌）

## 更新记录
- $today 初始化工作区
"@

Write-New (Join-Path $Root "_logs\$today.md") @"
# $today

- （时刻）　（动作 + 结果）
"@

Write-New (Join-Path $Root '_跑团工具\README.md') @"
# 跑团工具索引

| 脚本 | 作用 |
| --- | --- |
| （待补） | |

约定：分析脚本不必删，集中放这里并在上表登记用途。
"@

Write-Host ""
Write-Host "完成：$Root"
Write-Host "下一步：填 AGENTS.md 的口味与铁律 → 用 dsht-connect.ps1 连上 DSHT → 把会话 ID 记进 memory.md"