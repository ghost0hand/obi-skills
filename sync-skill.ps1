# 把工作区里的技能源文件同步进插件包。
#
# 单一事实来源是工作区里的 ../<skill>/（开发/维护在这里改），
# 插件包内的 skills/ 是分发用的**副本**——改完技能正文后跑一次本脚本，
# 否则插件注册的技能仍是旧正文（本机曾因此踩过一次坑）。
#
# 现在只有**一个技能**：obi-research（含两份深度参考与 6 个脚本）
#
# 用法：powershell -File sync-skill.ps1 [-Publish] [-BumpVersion N]
#   -Publish 额外把整个包同步到 profile 的 node_modules（需要写 ~/.dsh 的权限）

param(
  [switch]$Publish,
  [string]$Profile = "$env:USERPROFILE\.dsh\profiles\web",
  [int]$BumpVersion = 0
)

$ErrorActionPreference = 'Stop'
$pluginDir = $PSScriptRoot
$workspaceRoot = Split-Path $pluginDir -Parent

# 技能名 → 该技能目录下要一起分发的资源文件
$skills = @{
  'obi-research' = @('SKILL.md', 'obi_tools.py', 'rubbing_abbr.md', 'client.py',
                     'analyze_glyph.py', 'parts_annotate.py', 'seq_tools.py', 'viz_seq.py',
                     'reference/obi-service.md', 'reference/zdic-site.md')
}

foreach ($skill in $skills.Keys) {
  $workspaceSkill = Join-Path $workspaceRoot $skill
  $bundledSkill = Join-Path $pluginDir "skills\$skill"
  if (-not (Test-Path $workspaceSkill)) { Write-Warning "找不到技能源目录，跳过：$workspaceSkill"; continue }
  New-Item -ItemType Directory -Force -Path $bundledSkill | Out-Null
  foreach ($f in $skills[$skill]) {
    $src = Join-Path $workspaceSkill $f
    if (-not (Test-Path $src)) { Write-Warning "跳过缺失文件：$skill/$f"; continue }
    $dst = Join-Path $bundledSkill $f
    New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Write-Host "已同步 $skill/$f"
  }
}

if (-not $Publish) {
  Write-Host "`n只同步到了插件包内的 skills/。加 -Publish 可同时同步到 profile。"
  return
}

$dest = Join-Path $Profile 'node_modules\dsh-plugin-obi-toolchain'
if (-not (Test-Path $dest)) { throw "profile 里没有已安装的插件：$dest" }

foreach ($item in 'lib', 'skills', 'package.json', 'README.md', 'cordis.patch.example.yml') {
  $src = Join-Path $pluginDir $item
  if (-not (Test-Path $src)) { continue }
  $target = Join-Path $dest $item
  if (Test-Path $target) { Remove-Item -LiteralPath $target -Recurse -Force }
  Copy-Item -LiteralPath $src -Destination $target -Recurse -Force
  Write-Host "已发布 $item -> $dest"
}

$patchFile = Join-Path $Profile 'cordis.patch.yml'
if ($BumpVersion -gt 0) {
  # ⚠️ 坑（2026-09 本机踩过）：PowerShell 5.1 的 `Get-Content -Raw`（不带 -Encoding）会按 ANSI/GBK
  # 解码无 BOM 的 UTF-8 文件，`Set-Content -Encoding utf8` 再写回时**既加 BOM、又把中文变乱码**，
  # 且乱码会吞掉相邻换行，把 `- insert:` 并入上一行注释 —— 结果补丁层整块失效
  # （host 里 obi_* 与 mcp-obi-labeler 两层插件同时消失）。故这里一律走 .NET 显式 UTF-8 读写。
  $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
  $text = [System.IO.File]::ReadAllText($patchFile, $utf8NoBom)
  $before = ([regex]::Matches($text, '(?m)^\s*-\s+insert:')).Count
  $updated = [regex]::Replace($text, '\?v=\d+', "?v=$BumpVersion")
  if ($updated -eq $text) { Write-Warning "补丁文件里没有 ?v=N，未改动" }
  else {
    $after = ([regex]::Matches($updated, '(?m)^\s*-\s+insert:')).Count
    if ($after -ne $before) {
      throw "改动后 - insert: 数量由 $before 变成 $after，疑似编码损坏，已中止写入（补丁文件保持原样）"
    }
    [System.IO.File]::WriteAllText($patchFile, $updated, $utf8NoBom)
    $head = ([System.IO.File]::ReadAllBytes($patchFile)[0..2] | ForEach-Object { $_.ToString('X2') }) -join ' '
    Write-Host "已把补丁层的 ?v= 提升到 $BumpVersion（触发 host 重新 import；首字节=$head，无 BOM 应为 23 20 59）"
  }
}

Write-Host "`n完成。确认加载：看配置里的 logFile 是否新增三行 apply/skill 日志。"
