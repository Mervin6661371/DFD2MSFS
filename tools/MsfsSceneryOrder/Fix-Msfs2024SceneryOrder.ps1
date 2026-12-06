<#
.SYNOPSIS
    MSFS 2024 社区地景加载顺序修复工具

.DESCRIPTION
    用于修复 MSFS 2024 SU3 之后常见的"装了第三方机场地景，导航程序(SID/STAR/进近)消失"问题。

    原理：
      MSFS 2024 SU3 起，包加载顺序由 manifest.json 里的 package_order_hint 决定。
      2020 时代的老地景没有这个字段（或整包被判为 fs20 遗留包），会被加载到最后，
      从而覆盖 CUSTOM_NAVDATA 导航数据包，导致机场程序丢失。

    本工具做的事（只改 manifest.json 文本字段，不动 BGL/模型/贴图）：
      1. 扫描 Community，识别机场地景包及其当前状态（fs24/fs20、是否有 hint）
      2. 列出可修复的包，可交互式自选，也可用 -Packages 指定
      3. 备份所有被改的 manifest.json 和 Content.xml
      4. 写入 package_order_hint: CUSTOM_AIRPORT（必要时补 2024 版字段）
      5. 删除 Content.xml 里的旧缓存行，强制模拟器重新判定
      6. 生成一键还原脚本

.PARAMETER CommunityRoot
    Community 目录。省略时自动从 UserCfg.opt / 环境变量推断。

.PARAMETER ContentXmlPath
    Content.xml 路径。省略时自动查找。

.PARAMETER Packages
    只处理这些包（支持通配符）。例如 -Packages "wfscenerystudio-*","samscene3d-*"

.PARAMETER All
    不询问，处理所有"需要修复"的包。

.PARAMETER Hint
    package_order_hint 的值，默认 CUSTOM_AIRPORT。

.PARAMETER FixNavdataPatchHint
    把 hint 为 CUSTOM_NAVDATA_PATCH 的导航补丁包改成 CUSTOM_AIRPORT_PATCH
    （用于让导航补丁排在第三方机场地景之后加载）。

.PARAMETER DryRun
    只预览，不写任何文件。

.PARAMETER BackupDir
    备份目录。省略时自动在 Community 同级创建 _scenery-order-backup-<时间>。

.PARAMETER Restore
    还原模式，配合 -BackupDir 使用。

.PARAMETER Yes
    不再二次确认。

.EXAMPLE
    .\Fix-Msfs2024SceneryOrder.ps1 -DryRun

.EXAMPLE
    .\Fix-Msfs2024SceneryOrder.ps1 -Packages "wfscenerystudio-*","kui-*"

.EXAMPLE
    .\Fix-Msfs2024SceneryOrder.ps1 -All -FixNavdataPatchHint

.EXAMPLE
    .\Fix-Msfs2024SceneryOrder.ps1 -Restore -BackupDir "D:\msfs2024\_scenery-order-backup-20261205-000000"
#>
[CmdletBinding()]
param(
    [string]$CommunityRoot,
    [string]$ContentXmlPath,
    [string[]]$Packages,
    [switch]$All,
    [string]$Hint = 'CUSTOM_AIRPORT',
    [switch]$FixNavdataPatchHint,
    [switch]$DryRun,
    [string]$BackupDir,
    [switch]$Restore,
    [switch]$Yes
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Write-Step { param([string]$Message) Write-Host "[*] $Message" -ForegroundColor Cyan }
function Write-Ok { param([string]$Message) Write-Host "[+] $Message" -ForegroundColor Green }
function Write-Note { param([string]$Message) Write-Host "[!] $Message" -ForegroundColor Yellow }
function Write-Fail { param([string]$Message) Write-Host "[-] $Message" -ForegroundColor Red }

function Get-Prop {
    param($Object, [string]$Name, [string]$Default = '')
    if ($null -eq $Object) { return $Default }
    $property = $Object.PSObject.Properties[$Name]
    if ($property -and $null -ne $property.Value) { return [string]$property.Value }
    return $Default
}
function Assert-SimulatorClosed {
    foreach ($name in @('FlightSimulator2024', 'FlightSimulator', 'FlightSimulator2020')) {
        if (Get-Process -Name $name -ErrorAction SilentlyContinue) {
            throw "Microsoft Flight Simulator ($name) 正在运行。请完全退出模拟器后再运行本工具。"
        }
    }
}

function Test-CommunityFolder {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return $false }
    $hit = Get-ChildItem -LiteralPath $Path -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json') -PathType Leaf } |
        Select-Object -First 1
    return [bool]$hit
}

function Resolve-CommunityRoot {
    param([string]$Explicit)

    if ($Explicit) {
        if (-not (Test-Path -LiteralPath $Explicit -PathType Container)) {
            throw "指定的路径不存在: $Explicit"
        }
        $resolved = (Resolve-Path -LiteralPath $Explicit).Path
        foreach ($name in @('Community', 'Community2024')) {
            $candidate = Join-Path $resolved $name
            if (Test-CommunityFolder $candidate) {
                Write-Step "使用 Community: $candidate"
                return $candidate
            }
        }
        if (Test-CommunityFolder $resolved) {
            Write-Step "使用 Community: $resolved"
            return $resolved
        }
        throw "这个目录里没有找到插件（没有包含 manifest.json 的子文件夹）: $resolved"
    }

    if ($env:MSFS2024_COMMUNITY -and (Test-CommunityFolder $env:MSFS2024_COMMUNITY)) {
        Write-Step "使用环境变量 MSFS2024_COMMUNITY: $env:MSFS2024_COMMUNITY"
        return (Resolve-Path -LiteralPath $env:MSFS2024_COMMUNITY).Path
    }

    $configs = @(
        @{ Kind = 'Steam / 独立版'; Path = (Join-Path $env:APPDATA 'Microsoft Flight Simulator 2024\UserCfg.opt') },
        @{ Kind = 'MS Store 版'; Path = (Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt') },
        @{ Kind = 'MSFS 2020'; Path = (Join-Path $env:APPDATA 'Microsoft Flight Simulator\UserCfg.opt') }
    )
    foreach ($config in $configs) {
        $configPath = $config.Path
        if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) { continue }
        $match = Select-String -LiteralPath $configPath -Pattern '^\s*InstalledPackagesPath\s+"([^"]+)"' | Select-Object -First 1
        if (-not $match) { continue }
        $installed = $match.Matches[0].Groups[1].Value
        foreach ($name in @('Community', 'Community2024')) {
            $candidate = Join-Path $installed $name
            if (Test-CommunityFolder $candidate) {
                Write-Step "从 $($config.Kind) 配置读取: $candidate"
                return $candidate
            }
        }
    }

    Write-Note '自动查找 Community 失败。'
    if (-not $Yes -and -not $DryRun) {
        Write-Host '  请粘贴 Community 文件夹的完整路径（例如 E:\MSFS2024\Community），直接回车退出。' -ForegroundColor Yellow
        $manual = Read-Host 'Community 路径'
        if (-not [string]::IsNullOrWhiteSpace($manual)) {
            $manual = $manual.Trim().Trim('"').Trim("'")
            if (Test-CommunityFolder $manual) { return (Resolve-Path -LiteralPath $manual).Path }
            foreach ($name in @('Community', 'Community2024')) {
                $candidate = Join-Path $manual $name
                if (Test-CommunityFolder $candidate) { return $candidate }
            }
            throw "这个路径里没找到插件: $manual"
        }
    }
    throw '找不到 Community 目录，请用 -CommunityRoot "<路径>" 指定。'
}

function Resolve-ContentXmlPath {
    param([string]$Explicit)
    if ($Explicit) {
        if (-not (Test-Path -LiteralPath $Explicit -PathType Leaf)) {
            throw "Content.xml 不存在: $Explicit"
        }
        return (Resolve-Path -LiteralPath $Explicit).Path
    }
    $roots = @(
        (Join-Path $env:APPDATA 'Microsoft Flight Simulator 2024'),
        (Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache'),
        (Join-Path $env:APPDATA 'Microsoft Flight Simulator')
    )
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
        $hit = Get-ChildItem -LiteralPath $root -Recurse -Depth 2 -Filter 'Content.xml' -File -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    Write-Note '没有自动找到 Content.xml（会跳过缓存清理，首次修改可能不生效）。'
    if (-not $Yes -and -not $DryRun) {
        $manual = Read-Host '可粘贴 Content.xml 完整路径，直接回车跳过'
        if (-not [string]::IsNullOrWhiteSpace($manual)) {
            $manual = $manual.Trim().Trim('"').Trim("'")
            if (Test-Path -LiteralPath $manual -PathType Leaf) { return (Resolve-Path -LiteralPath $manual).Path }
            Write-Note "路径无效，已跳过: $manual"
        }
    }
    return $null
}

function Get-PackageClassMap {
    param([string]$Path)
    $map = @{}
    if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $map }
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
        if ($line -match '<Package name="communityfs(20|24)-([^"]+)"') {
            $map[$Matches[2]] = "fs$($Matches[1])"
        }
    }
    return $map
}

function Test-AirportScenery {
    param([string]$Name, [string]$ContentType, [string]$SceneryIndexDir)
    if ($SceneryIndexDir) {
        $dat = Join-Path $SceneryIndexDir ($Name + '.dat')
        if (Test-Path -LiteralPath $dat -PathType Leaf) { return $true }
    }
    if ($ContentType -eq 'SCENERY' -and $Name -match '(?i)airport|(?<![a-z0-9])z[a-z]{3}(?![a-z0-9])') { return $true }
    return $false
}

function Update-ManifestFile {
    param([string]$Path, [string]$HintValue, [bool]$FullConvert, [switch]$ForceSceneryType)
    $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    $obj = $text | ConvertFrom-Json
    $obj | Add-Member -NotePropertyName package_order_hint -NotePropertyValue $HintValue -Force
    if ($ForceSceneryType) {
        $obj | Add-Member -NotePropertyName content_type -NotePropertyValue 'SCENERY' -Force
    }
    if ($FullConvert) {
        $obj | Add-Member -NotePropertyName minimum_game_version -NotePropertyValue '1.9.24' -Force
        $obj | Add-Member -NotePropertyName minimum_compatibility_version -NotePropertyValue '9.21.0.251' -Force
        $obj | Add-Member -NotePropertyName builder -NotePropertyValue 'Microsoft Flight Simulator 2024' -Force
    }
    $json = $obj | ConvertTo-Json -Depth 8
    $null = $json | ConvertFrom-Json
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $json, $utf8)
}

function Remove-ContentXmlEntries {
    param([string]$Path, [string[]]$Names)
    if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return 0 }
    $lines = Get-Content -LiteralPath $Path -Encoding UTF8
    $escaped = @($Names | ForEach-Object { [regex]::Escape($_) })
    $pattern = 'communityfs(20|24)-(' + ($escaped -join '|') + ')"'
    $kept = @($lines | Where-Object { $_ -notmatch $pattern })
    $removed = $lines.Count - $kept.Count
    if ($removed -gt 0) {
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllLines($Path, $kept, $utf8)
    }
    return $removed
}

function New-RestoreScript {
    param([string]$Directory)
    $content = @'
# 一键还原：本脚本由 Fix-Msfs2024SceneryOrder.ps1 生成
$ErrorActionPreference = 'Stop'
$backup = $PSScriptRoot
$csv = Join-Path $backup 'changed-packages.csv'
if (-not (Test-Path $csv)) { throw "找不到 changed-packages.csv" }
$rows = Import-Csv -LiteralPath $csv -Encoding UTF8
$community = (Get-Content (Join-Path $backup 'community-root.txt') -Raw -Encoding UTF8).Trim()
$count = 0
foreach ($row in $rows) {
    $src = Join-Path $backup ($row.Package + '\manifest.json')
    $dst = Join-Path $community ($row.Package + '\manifest.json')
    if ((Test-Path $src) -and (Test-Path $dst)) {
        Copy-Item $src $dst -Force
        $count++
    }
}
$contentXmlBackup = Join-Path $backup 'Content.xml'
if (Test-Path $contentXmlBackup) {
    $contentXmlTarget = (Get-Content (Join-Path $backup 'content-xml-path.txt') -Raw -Encoding UTF8).Trim()
    if ($contentXmlTarget -and (Test-Path (Split-Path $contentXmlTarget -Parent))) {
        Copy-Item $contentXmlBackup $contentXmlTarget -Force
    }
}
Write-Host "已还原 $count 个 manifest.json 及 Content.xml，请重启模拟器。" -ForegroundColor Green
'@
    $path = Join-Path $Directory 'restore.ps1'
    $utf8Bom = New-Object System.Text.UTF8Encoding($true)
    [System.IO.File]::WriteAllText($path, $content, $utf8Bom)

    # 同时生成可双击的一键还原 .cmd
    $cmdContent = @'
@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0"

set "PS_EXE=powershell.exe"
where pwsh.exe >nul 2>nul
if not errorlevel 1 set "PS_EXE=pwsh.exe"

"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore.ps1"
set "RESULT=%ERRORLEVEL%"

echo.
if /i not "%RESULT%"=="0" echo Restore failed with exit code %RESULT%.
popd
pause
exit /b %RESULT%
'@
    $cmdPath = Join-Path $Directory '一键还原.cmd'
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($cmdPath, $cmdContent, $utf8NoBom)

    return $path
}

# ---------------- 主流程 ----------------

if ($Restore) {
    if (-not $BackupDir -or -not (Test-Path -LiteralPath $BackupDir -PathType Container)) {
        throw '还原模式需要 -BackupDir "<备份目录>"'
    }
    $script = Join-Path $BackupDir 'restore.ps1'
    if (-not (Test-Path -LiteralPath $script -PathType Leaf)) {
        throw "备份目录里没有 restore.ps1: $BackupDir"
    }
    & $script
    exit 0
}

Assert-SimulatorClosed

$community = Resolve-CommunityRoot -Explicit $CommunityRoot
$contentXml = Resolve-ContentXmlPath -Explicit $ContentXmlPath
$sceneryIndexDir = $null
if ($contentXml) {
    $candidate = Join-Path (Split-Path $contentXml -Parent) 'SceneryIndexes'
    if (Test-Path -LiteralPath $candidate -PathType Container) { $sceneryIndexDir = $candidate }
}
Write-Step "Community: $community"
Write-Step "Content.xml: $(if ($contentXml) { $contentXml } else { '(未找到，将跳过缓存清理)' })"

$classMap = Get-PackageClassMap -Path $contentXml

$items = @()
foreach ($dir in Get-ChildItem -LiteralPath $community -Directory) {
    $manifestPath = Join-Path $dir.FullName 'manifest.json'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { continue }
    try {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        Write-Note "跳过（manifest 解析失败）: $($dir.Name)"
        continue
    }
    $contentType = Get-Prop $manifest 'content_type'
    $currentHint = Get-Prop $manifest 'package_order_hint'
    $minGame = Get-Prop $manifest 'minimum_game_version'
    $minCompat = Get-Prop $manifest 'minimum_compatibility_version'
    $builderValue = Get-Prop $manifest 'builder'
    $class = if ($classMap.ContainsKey($dir.Name)) { $classMap[$dir.Name] } else { 'unknown' }
    $isAirport = Test-AirportScenery -Name $dir.Name -ContentType $contentType -SceneryIndexDir $sceneryIndexDir
    if (-not $isAirport -and $contentType -ne 'SCENERY' -and -not ($FixNavdataPatchHint -and $currentHint -eq 'CUSTOM_NAVDATA_PATCH')) { continue }
    $needsHint = [string]::IsNullOrWhiteSpace($currentHint)
    $needsPatchFix = $FixNavdataPatchHint -and ($currentHint -eq 'CUSTOM_NAVDATA_PATCH')
    $looks2024 = ($minGame -eq '1.9.24') -and
        (-not [string]::IsNullOrWhiteSpace($minCompat)) -and
        ($builderValue -eq 'Microsoft Flight Simulator 2024')
    $needsFix = ($class -eq 'fs20') -or $needsHint -or $needsPatchFix
    $status = if ($needsFix) { '需要修复' } elseif ($class -eq 'unknown' -and $looks2024) { '已改/待确认' } else { '正常' }
    $items += [pscustomobject]@{
        Package = $dir.Name
        Type = $contentType
        Class = $class
        Hint = $(if ($currentHint) { $currentHint } else { '(空)' })
        Airport = $isAirport
        NeedsFix = $needsFix
        NeedsPatchFix = $needsPatchFix
        Looks2024 = $looks2024
        Status = $status
    }
}

if ($items.Count -eq 0) {
    Write-Note '没有发现可处理的地景包。'
    exit 0
}

$items = @($items | Sort-Object @{ Expression = 'NeedsFix'; Descending = $true }, Package)

Write-Host ''
Write-Host ('{0,-4} {1,-3} {2,-54} {3,-9} {4,-6} {5,-24} {6}' -f '#', '机', '包名', '类型', '判定', 'hint', '状态') -ForegroundColor DarkGray
for ($i = 0; $i -lt $items.Count; $i++) {
    $row = $items[$i]
    $status = $row.Status
    $color = if ($row.NeedsFix) { 'Yellow' } elseif ($status -eq '已改/待确认') { 'Cyan' } else { 'DarkGray' }
    $airportMark = if ($row.Airport) { 'Y' } else { '-' }
    Write-Host ('{0,-4} {1,-3} {2,-54} {3,-9} {4,-6} {5,-24} {6}' -f ($i + 1), $airportMark, $row.Package, $row.Type, $row.Class, $row.Hint, $status) -ForegroundColor $color
}
Write-Host ''

$fixable = @($items | Where-Object { $_.NeedsFix })
if ($fixable.Count -eq 0) {
    Write-Ok '所有地景包都已是 fs24 + hint，无需修复。'
    exit 0
}
$fixableAirport = @($fixable | Where-Object { $_.Airport })
Write-Step "需要修复: $($fixable.Count) / 共 $($items.Count)（其中机场地景 $($fixableAirport.Count) 个）"

if ($DryRun) {
    Write-Note '这是预览模式（-DryRun），没有修改任何文件。'
    exit 0
}

# 选择要处理的包
$selected = @()
if ($Packages) {
    foreach ($pattern in $Packages) {
        $matched = @($items | Where-Object { $_.Package -like $pattern })
        if ($matched.Count -eq 0) { Write-Note "没有匹配的包: $pattern" }
        $selected += $matched
    }
}
elseif ($All) {
    $selected = $fixable
}
else {
    Write-Host '请输入要修复的编号（支持 1,3,5-8 这种写法）' -ForegroundColor Cyan
    Write-Host '  直接回车 = 全部"需要修复"的机场地景；输入 a = 全部待修复项（含非机场）；q = 退出' -ForegroundColor Cyan
    $answer = Read-Host '选择'
    if ($answer -eq 'q') { exit 0 }
    if ([string]::IsNullOrWhiteSpace($answer)) {
        $selected = $fixableAirport
    }
    elseif ($answer -eq 'a') {
        $selected = $fixable
    }
    else {
        foreach ($chunk in ($answer -split ',')) {
            $chunk = $chunk.Trim()
            if ($chunk -match '^(\d+)\s*-\s*(\d+)$') {
                $from = [int]$Matches[1]; $to = [int]$Matches[2]
                for ($n = $from; $n -le $to; $n++) {
                    if ($n -ge 1 -and $n -le $items.Count) { $selected += $items[$n - 1] }
                }
            }
            elseif ($chunk -match '^\d+$') {
                $n = [int]$chunk
                if ($n -ge 1 -and $n -le $items.Count) { $selected += $items[$n - 1] }
            }
        }
    }
}

$selected = @($selected | Sort-Object Package -Unique)
if ($selected.Count -eq 0) { Write-Note '没有选择任何包。'; exit 0 }

Write-Host ''
Write-Step "将修改 $($selected.Count) 个包："
$selected | ForEach-Object { Write-Host "    - $($_.Package)  [$($_.Class)] hint=$($_.Hint)" }

if (-not $Yes) {
    $confirm = Read-Host '确认执行？(y/N)'
    if ($confirm -notmatch '^(y|Y)$') { Write-Note '已取消。'; exit 0 }
}

# 备份
if (-not $BackupDir) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $BackupDir = Join-Path (Split-Path $community -Parent) "_scenery-order-backup-$stamp"
}
New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

$changed = @()
$failed = @()
foreach ($row in $selected) {
    $manifestPath = Join-Path (Join-Path $community $row.Package) 'manifest.json'
    try {
        $backupTarget = Join-Path (Join-Path $BackupDir $row.Package) 'manifest.json'
        $backupDirPath = Split-Path $backupTarget -Parent
        if (-not (Test-Path $backupDirPath)) { New-Item -ItemType Directory -Path $backupDirPath -Force | Out-Null }
        Copy-Item -LiteralPath $manifestPath -Destination $backupTarget -Force

        $fullConvert = ($row.Class -ne 'fs24')
        $hintValue = if ($row.NeedsPatchFix -and $row.Hint -eq 'CUSTOM_NAVDATA_PATCH') { 'CUSTOM_AIRPORT_PATCH' } else { $Hint }
        Update-ManifestFile -Path $manifestPath -HintValue $hintValue -FullConvert $fullConvert -ForceSceneryType:$row.NeedsPatchFix
        $changed += [pscustomobject]@{
            Package = $row.Package
            OldClass = $row.Class
            OldHint = $row.Hint
            NewHint = $hintValue
            Converted = $fullConvert
        }
        Write-Ok "$($row.Package) -> $hintValue$(if ($fullConvert) { ' (转 2024 风格)' } else { '' })"
    }
    catch {
        $failed += "$($row.Package): $($_.Exception.Message)"
        Write-Fail "$($row.Package) 修改失败: $($_.Exception.Message)"
    }
}

# 备份 Content.xml 并清理缓存行
if ($contentXml) {
    Copy-Item -LiteralPath $contentXml -Destination (Join-Path $BackupDir 'Content.xml') -Force
    Set-Content -LiteralPath (Join-Path $BackupDir 'content-xml-path.txt') -Value $contentXml -Encoding UTF8
    $removed = Remove-ContentXmlEntries -Path $contentXml -Names @($changed | ForEach-Object { $_.Package })
    Write-Ok "Content.xml 清理缓存行: $removed"
}

$changed | Export-Csv -LiteralPath (Join-Path $BackupDir 'changed-packages.csv') -NoTypeInformation -Encoding UTF8
Set-Content -LiteralPath (Join-Path $BackupDir 'community-root.txt') -Value $community -Encoding UTF8
$restoreScript = New-RestoreScript -Directory $BackupDir

Write-Host ''
Write-Ok "完成：$($changed.Count) 个包已修改，失败 $($failed.Count) 个"
Write-Step "备份目录: $BackupDir"
Write-Step "还原脚本: $restoreScript"
Write-Step ("一键还原: " + (Join-Path $BackupDir '一键还原.cmd') + "  (可双击运行)")
Write-Note '请重启 MSFS 2024 生效。'
if ($failed.Count -gt 0) {
    Write-Note '失败列表：'
    $failed | ForEach-Object { Write-Host "    - $_" -ForegroundColor Red }
}
