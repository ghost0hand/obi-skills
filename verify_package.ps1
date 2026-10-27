# 验证分发包：解压 → 列结构 → 与「已安装并运行中的版本」逐文件比对哈希
$ErrorActionPreference = "Stop"
$DIST = Join-Path (Split-Path $PSScriptRoot -Parent) "dist"
$name = "dsh-plugin-obi-toolchain"
$ver = "1.1.1"
$installed = Join-Path $env:USERPROFILE ".dsh\profiles\web\node_modules\$name"
$tmp = Join-Path $env:TEMP "obi_pkg_verify"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

Write-Output "=== 1) zip 条目 ==="
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::OpenRead((Join-Path $DIST "$name-$ver.zip"))
$z.Entries | ForEach-Object { "  {0,-62} {1,7:N0} B" -f $_.FullName, $_.Length }
$z.Dispose()

Write-Output "`n=== 2) 解压 ==="
Expand-Archive -Path (Join-Path $DIST "$name-$ver.zip") -DestinationPath $tmp -Force
$root = Join-Path $tmp "$name-$ver"
"  解压到 $root"

Write-Output "`n=== 3) 与已安装运行版比对（逐文件 SHA256） ==="
$files = Get-ChildItem $root -Recurse -File
$same = 0; $diff = @(); $missing = @()
foreach ($f in $files) {
    $rel = $f.FullName.Substring($root.Length + 1)
    $inst = Join-Path $installed $rel
    if (-not (Test-Path $inst)) { $missing += $rel; continue }
    if ((Get-FileHash $f.FullName).Hash -eq (Get-FileHash $inst).Hash) { $same++ } else { $diff += $rel }
}
"  包内文件 {0} 个；与安装版一致 {1} 个" -f $files.Count, $same
if ($diff.Count) { "  ✗ 内容不一致: " + ($diff -join ", ") } else { "  ✓ 无内容差异" }
if ($missing.Count) { "  ⚠ 安装版缺少（未发布或属新增）: " + ($missing -join ", ") } else { "  ✓ 安装版无缺失" }

Write-Output "`n=== 4) 关键文件核对 ==="
foreach ($rel in @("package.json", "lib\index.js", "lib\epistemics.js", "skills\obi-research\SKILL.md",
                   "skills\obi-research\client.py", "skills\obi-research\reference\obi-service.md",
                   "skills\obi-research\reference\zdic-site.md", "INSTALL.md", "README.md",
                   "cordis.patch.example.yml")) {
    $p = Join-Path $root $rel
    $ok = Test-Path $p
    "  {0,-50} {1}" -f $rel, ($(if ($ok) { "✓ " + (Get-Item $p).Length + " B" } else { "✗ 缺失" }))
}

Write-Output "`n=== 5) 包内版本号 ==="
$pj = Get-Content (Join-Path $root "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
"  name={0}  version={1}" -f $pj.name, $pj.version
"  文件名版本一致: {0}" -f ((Join-Path $DIST "$name-$ver.zip") -and $pj.version -eq $ver)

Write-Output "`n=== 6) tgz 条目（前 8 行） ==="
tar -tzf (Join-Path $DIST "$name-$ver.tgz") | Select-Object -First 8 | ForEach-Object { "  $_" }

Remove-Item $tmp -Recurse -Force
