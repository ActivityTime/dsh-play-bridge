# dsht-connect.ps1 —— 连上 DSH 桌面版 Web（不依赖 token）
# 用法：
#   $s = & .\dsht-connect.ps1                # 自动找端口并签 cookie
#   $s = & .\dsht-connect.ps1 -Port 53735    # 指定端口
#   返回：Port / Authority / CookieName / Cookie / BaseUrl
#
# 原理：token 每进程随机且不落盘；但 cookie 签名密钥持久存在凭据库，
#       本地可以自行签发。详见 references/01-连接与鉴权.md
param(
  [int]$Port = 0,
  [string]$Credentials = '',
  [string]$ProcessName = 'DSH NEXT',
  [int]$MaxAgeDays = 30
)

if (-not $Credentials) {
  $home_ = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
  $Credentials = Join-Path $home_ '.credentials.yaml'
}
if (-not (Test-Path -LiteralPath $Credentials)) { throw "找不到凭据库：$Credentials（用 -Credentials 或设置 DSH_HOME）" }

function ConvertTo-B64Url([byte[]]$Bytes) {
  [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
}

# 1) 取 secret（明文 base64url，32 字节）
$raw = Get-Content -LiteralPath $Credentials -Raw
$m = [regex]::Match($raw, 'client-connection/browser-session:\s*\r?\n\s*kind:\s*grant\s*\r?\n\s*payload:\s*\r?\n\s*version:\s*1\s*\r?\n\s*secret:\s*([A-Za-z0-9_\-]{40,50})')
if (-not $m.Success) { throw "未在凭据库找到 client-connection/browser-session 的 secret" }
$secretStr = $m.Groups[1].Value
$secretBytes = [Convert]::FromBase64String($secretStr.Replace('-','+').Replace('_','/') + ('=' * ((4 - $secretStr.Length % 4) % 4)))
if ($secretBytes.Length -ne 32) { throw "secret 长度异常: $($secretBytes.Length)" }

# 2) 找端口：扫主进程的 127.0.0.1 监听，取返回 401 的那个
if ($Port -eq 0) {
  $pids = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id
  if (-not $pids) { throw "进程 '$ProcessName' 没在跑" }
  $cands = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $pids -contains $_.OwningProcess -and $_.LocalAddress -eq '127.0.0.1' } |
    Select-Object -ExpandProperty LocalPort -Unique
  foreach ($p in $cands) {
    try {
      $r = Invoke-WebRequest -Uri "http://127.0.0.1:$p/" -MaximumRedirection 0 -SkipHttpErrorCheck -TimeoutSec 3
      if ($r.StatusCode -eq 401) { $Port = $p; break }
    } catch { }
  }
  if ($Port -eq 0) { throw "未找到需要鉴权的 Web 端口" }
}

# 3) 签 cookie
$authority = "127.0.0.1:$Port"
$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$payload = [ordered]@{ version = 1; authority = $authority; issuedAt = $now; expiresAt = $now + $MaxAgeDays * 86400000 }
$body = ConvertTo-B64Url ([Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress)))
$hmac = [Security.Cryptography.HMACSHA256]::new($secretBytes)
$sig = ConvertTo-B64Url ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($body)))
$cookieValue = "v1.$body.$sig"
$name = 'dsh-auth-' + (ConvertTo-B64Url ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($authority))))

[pscustomobject]@{
  Port       = $Port
  Authority  = $authority
  CookieName = $name
  Cookie     = "$name=$cookieValue"
  BaseUrl    = "http://$authority"
}