# 打包 dsh-plugin-obi-toolchain（版本号取自 package.json，不另行设定）
$ErrorActionPreference = "Stop"
$R = $PSScriptRoot                                          # 插件根目录＝本脚本所在目录
$DIST = Join-Path (Split-Path $PSScriptRoot -Parent) "dist" # 默认输出到同级 dist\

$pkg = Get-Content "$R\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$ver = $pkg.version
$name = $pkg.name
$stage = Join-Path $env:TEMP "$name-$ver"
$DIST = Join-Path $DIST $ver                 # 输出到 dist\<版本>\
$zip = Join-Path $DIST "$name-$ver.zip"
$tgz = Join-Path $DIST "$name-$ver.tgz"
$rar = Join-Path $DIST "$ver.rar"

Write-Output "包名 $name  版本 $ver"
New-Item -ItemType Directory -Force -Path $DIST | Out-Null
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# 1) 复制内容（lib / skills / package.json / README.md / INSTALL.md / cordis.patch.example.yml / test 的 .mjs）
foreach ($item in @("lib", "skills", "package.json", "README.md", "INSTALL.md", "cordis.patch.example.yml")) {
    Copy-Item (Join-Path $R $item) -Destination $stage -Recurse -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $stage "test") | Out-Null
Copy-Item "$R\test\*.mjs" (Join-Path $stage "test") -Force

# 2) 清掉不该进包的东西
Get-ChildItem $stage -Recurse -Force -Include "__pycache__", "*.pyc", ".ipynb_checkpoints" -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem $stage -Recurse -Force -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

Write-Output "--- 暂存目录内容 ---"
Get-ChildItem $stage -Recurse -File | ForEach-Object {
    "  {0,-58} {1,8:N0} B" -f $_.FullName.Replace("$stage\", ""), $_.Length
}

# 3) 打 zip
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path $stage -DestinationPath $zip -CompressionLevel Optimal

# 4) 打 tgz（保留顶层目录，解包不散落）
if (Test-Path $tgz) { Remove-Item $tgz -Force }
tar -czf $tgz -C $env:TEMP "$name-$ver"

# 4b) 打 rar（若装了 WinRAR）
$rarMade = $false
$RarExe = "C:\Program Files\WinRAR\Rar.exe"
if (Test-Path $RarExe) {
    if (Test-Path $rar) { Remove-Item $rar -Force }
    Push-Location $env:TEMP
    & $RarExe a -ep1 -r -m3 -inul $rar "$name-$ver"
    Pop-Location
    $rarMade = Test-Path $rar
}

# 5) 校验和
$arts = @($zip, $tgz) + $(if ($rarMade) { @($rar) } else { @() })
$sums = @()
foreach ($f in $arts) {
    $h = (Get-FileHash $f -Algorithm SHA256).Hash.ToLower()
    $sums += "$h  $(Split-Path $f -Leaf)"
    "  {0}  {1:N1} MB  sha256={2}" -f (Split-Path $f -Leaf), ((Get-Item $f).Length / 1MB), $h.Substring(0, 16)
}
$sums | Set-Content (Join-Path $DIST "SHA256SUMS.txt") -Encoding ASCII
Write-Output "`n产物目录: $DIST"
Get-ChildItem $DIST | Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 2) } } | Format-Table -AutoSize
