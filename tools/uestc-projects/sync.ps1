# sync.ps1 — UESTC Projects 数据快照刷新脚本
#
# 用法：
#   pwsh ./sync.ps1              # 刷新 data.js 里所有仓库的 stars / forks / language / pushedAt / archived
#   pwsh ./sync.ps1 -DryRun      # 只打印结果，不写回 data.js
#
# 说明：
#   * 人工字段（repo / cat / title / desc / note / tags）原样保留，只更新自动字段。
#   * 优先用 `gh auth token` 拿本机已登录的 GitHub 令牌（5000 次/小时）；没有 gh 时退回
#     $env:GITHUB_TOKEN，再没有就匿名请求（60 次/小时，49 个仓库可能不够）。
#   * 仓库改名 / 转移后 GitHub 会自动重定向，脚本会把 repo 字段更新为新的 owner/name。
#   * 某个仓库请求失败时保留旧数据并继续，最后汇总失败列表。
param(
    [string]$DataFile = (Join-Path $PSScriptRoot 'data.js'),
    [switch]$DryRun
)

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$utf8NoBom = [Text.UTF8Encoding]::new($false)
$today = (Get-Date).ToString('yyyy-MM-dd')

# ------------------------------------------------ 读取 data.js
$txt = [IO.File]::ReadAllText($DataFile, [Text.Encoding]::UTF8)
$m = [regex]::Match($txt, '(?s)window\.UESTC_PROJECTS\s*=\s*(\{.*\})\s*;')
if (-not $m.Success) { throw "无法在 $DataFile 中找到 window.UESTC_PROJECTS = {...};" }
$data = $m.Groups[1].Value | ConvertFrom-Json
$repos = @($data.repos)
Write-Host ("Loaded {0} repos from {1}" -f $repos.Count, $DataFile)

# ------------------------------------------------ 获取令牌
$token = $env:GITHUB_TOKEN
if (-not $token) {
    try { $token = (& gh auth token 2>$null | Select-Object -First 1) } catch { $token = $null }
}
if ($token) { Write-Host "Auth: gh token (5000 req/h)" } else { Write-Host "Auth: anonymous (60 req/h)" }

$headers = @{ 'User-Agent' = 'JingW-uestc-projects-sync'; 'Accept' = 'application/vnd.github+json' }
if ($token) { $headers['Authorization'] = "Bearer $token" }

# ------------------------------------------------ 逐个刷新
$failed = @()
$changed = 0
foreach ($r in $repos) {
    $slug = $r.repo
    try {
        $resp = Invoke-RestMethod -Uri "https://api.github.com/repos/$slug" -Headers $headers -TimeoutSec 30
        $new = [ordered]@{
            repo     = [string]$resp.full_name
            stars    = [int]$resp.stargazers_count
            forks    = [int]$resp.forks_count
            language = if ($resp.language) { [string]$resp.language } else { '' }
            pushedAt = if ($resp.pushed_at) { ([DateTimeOffset]$resp.pushed_at).UtcDateTime.ToString('yyyy-MM-dd') } else { '' }
            archived = [bool]$resp.archived
        }
        $diff = ($new.repo -ne $r.repo) -or ($new.stars -ne $r.stars) -or ($new.forks -ne $r.forks) -or
                ($new.language -ne $r.language) -or ($new.pushedAt -ne $r.pushedAt) -or ($new.archived -ne $r.archived)
        $r.repo = $new.repo; $r.stars = $new.stars; $r.forks = $new.forks
        $r.language = $new.language; $r.pushedAt = $new.pushedAt; $r.archived = $new.archived
        if ($diff) { $changed++ }
        Write-Host ("  ok   {0,-52} *{1,-5} f{2,-4} {3,-14} {4} {5}" -f $r.repo, $r.stars, $r.forks, $r.language, $r.pushedAt, $(if ($r.archived) { '[archived]' } else { '' }))
    }
    catch {
        $failed += $slug
        Write-Warning ("  FAIL {0}: {1}" -f $slug, $_.Exception.Message)
    }
}

# ------------------------------------------------ 写回 data.js
$header = @'
/* UESTC Projects · 电子科技大学开源仓库导航 —— 数据快照
 *
 * 字段说明：
 *   人工维护：repo（owner/name）、cat（study|thesis|campus|research）、title、desc、note、tags
 *   自动刷新：stars、forks、language、pushedAt、archived  ← 由同目录 sync.ps1 调 GitHub API 更新，请勿手改
 *
 * 新增仓库：在 repos 里加一行（自动字段留空），然后运行  pwsh ./sync.ps1
 */
'@
$lines = foreach ($r in $repos) {
    $o = [ordered]@{
        repo     = [string]$r.repo
        cat      = [string]$r.cat
        title    = [string]$r.title
        desc     = [string]$r.desc
        note     = [string]$r.note
        tags     = @($r.tags | ForEach-Object { [string]$_ })
        stars    = [int]$r.stars
        forks    = [int]$r.forks
        language = [string]$r.language
        pushedAt = [string]$r.pushedAt
        archived = [bool]$r.archived
    }
    ($o | ConvertTo-Json -Compress -Depth 4)
}
$body = "window.UESTC_PROJECTS = {`n  `"updatedAt`": `"$today`",`n  `"repos`": [`n    " + ($lines -join ",`n    ") + "`n  ]`n};`n"
$outText = ($header -replace "`r`n", "`n") + "`n" + $body

if ($DryRun) {
    Write-Host "DryRun: skip writing. changed=$changed failed=$($failed.Count)"
} else {
    [IO.File]::WriteAllText($DataFile, $outText, $utf8NoBom)
    Write-Host ("Wrote {0} ({1} repos, {2} changed, {3} failed)" -f $DataFile, $repos.Count, $changed, $failed.Count)
}
if ($failed.Count) { Write-Host ("Failed: " + ($failed -join ', ')); exit 1 }