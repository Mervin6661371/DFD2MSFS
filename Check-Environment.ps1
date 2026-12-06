[CmdletBinding()]
param(
    [string]$CommunityRoot,
    [string]$SdkRoot
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$toolkitRoot = $PSScriptRoot
$results = @()

function Add-Result {
    param([string]$Name, [string]$Level, [string]$Detail)
    $script:results += [pscustomobject]@{
        Check  = $Name
        Level  = $Level
        Detail = $Detail
    }
}

function Test-SdkRoot {
    param([string]$Root)
    if (-not $Root) { return $false }
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return $false }
    return (
        (Test-Path -LiteralPath (Join-Path $Root 'Tools\Bin\fspackagetool.exe') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $Root 'Tools\Bin\bglcomp.xsd') -PathType Leaf)
    )
}

function Find-Sdk {
    $candidates = @(
        $SdkRoot,
        $env:MSFS_SDK_ROOT,
        $env:MSFS_SDK,
        'C:\MSFS 2024 SDK', 'D:\MSFS 2024 SDK', 'E:\MSFS 2024 SDK', 'F:\MSFS 2024 SDK', 'G:\MSFS 2024 SDK',
        'C:\MSFS SDK', 'D:\MSFS SDK', 'E:\MSFS SDK', 'F:\MSFS SDK', 'G:\MSFS SDK'
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-SdkRoot $candidate)) { return (Resolve-Path -LiteralPath $candidate).Path }
    }
    $roots = @()
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        if ($drive.Root -match '^[A-Za-z]:\\$') { $roots += $drive.Root }
    }
    $roots += @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:USERPROFILE) |
        Where-Object { $_ }
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
        if (Test-SdkRoot $root) { return (Resolve-Path -LiteralPath $root).Path }
        foreach ($sub in (Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue)) {
            if (Test-SdkRoot $sub.FullName) { return $sub.FullName }
        }
    }
    return $null
}

function Get-CommunityPath {
    param([string]$Explicit)
    $paths = @()
    if ($Explicit) { $paths += $Explicit }
    if ($env:MSFS2024_COMMUNITY) { $paths += $env:MSFS2024_COMMUNITY }
    $configs = @(
        (Join-Path $env:APPDATA 'Microsoft Flight Simulator 2024\UserCfg.opt'),
        (Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt'),
        (Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.FlightSimulator_8wekyb3d8bbwe\LocalCache\UserCfg.opt')
    )
    foreach ($config in $configs) {
        if (-not $config -or -not (Test-Path -LiteralPath $config -PathType Leaf)) { continue }
        $match = Select-String -LiteralPath $config -Pattern '^\s*InstalledPackagesPath\s+"([^"]+)"' |
            Select-Object -First 1
        if (-not $match) { continue }
        $installed = $match.Matches[0].Groups[1].Value
        foreach ($name in @('Community', 'Community2024')) {
            $candidate = Join-Path $installed $name
            if (Test-Path -LiteralPath $candidate -PathType Container) { $paths += $candidate }
        }
    }
    foreach ($candidate in $paths) {
        $resolved = $candidate
        if (Test-Path -LiteralPath $candidate -PathType Container) {
            $resolved = (Resolve-Path -LiteralPath $candidate).Path
            $hasPackage = Get-ChildItem -LiteralPath $resolved -Directory -ErrorAction SilentlyContinue |
                Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json') -PathType Leaf } |
                Select-Object -First 1
            if ($hasPackage) { return $resolved }
        }
    }
    return $null
}

Write-Host ''
Write-Host '=== DFDV2 工具包 · 环境自检 ===' -ForegroundColor Cyan
Write-Host "工具目录: $toolkitRoot"
Write-Host ''

# 1) PowerShell
$psVersion = $PSVersionTable.PSVersion
if ($psVersion.Major -ge 5) {
    Add-Result 'PowerShell' 'OK' $psVersion.ToString()
}
else {
    Add-Result 'PowerShell' 'FAIL' "版本过低: $psVersion（需要 5.1+）"
}

# 2) Node 运行时
$node = Join-Path $toolkitRoot 'runtime\node.exe'
if (Test-Path -LiteralPath $node -PathType Leaf) {
    $nodeVersion = 'unknown'
    try { $nodeVersion = (& $node --version 2>$null) } catch { }
    Add-Result 'Node 运行时' 'OK' "runtime\node.exe ($nodeVersion)"
}
else {
    Add-Result 'Node 运行时' 'FAIL' '缺少 runtime\node.exe，工具包不完整'
}

# 3) 输入数据库
$inputDir = Join-Path $toolkitRoot 'input'
$dbs = @(Get-ChildItem -LiteralPath $inputDir -Filter '*.s3db' -File -ErrorAction SilentlyContinue)
if ($dbs.Count -eq 1) {
    Add-Result 'DFDv2 数据库' 'OK' ("{0}  ({1:N0} MB)" -f $dbs[0].Name, ($dbs[0].Length / 1MB))
}
elseif ($dbs.Count -eq 0) {
    Add-Result 'DFDv2 数据库' 'FAIL' 'input 目录里没有 .s3db'
}
else {
    Add-Result 'DFDv2 数据库' 'WARN' "input 里有 $($dbs.Count) 个 .s3db，只应保留一个"
}

# 4) MSFS SDK
$sdk = Find-Sdk
if ($sdk) {
    Add-Result 'MSFS 2024 SDK' 'OK' $sdk
}
else {
    Add-Result 'MSFS 2024 SDK' 'FAIL' '未找到（需要 Tools\Bin\fspackagetool.exe）'
}

# 5) 输出目录可写
$outputDir = Join-Path $toolkitRoot 'output'
try {
    if (-not (Test-Path -LiteralPath $outputDir -PathType Container)) {
        New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    }
    $probe = Join-Path $outputDir ('.write-test-' + [guid]::NewGuid().ToString('N'))
    Set-Content -LiteralPath $probe -Value 'ok' -Encoding ASCII
    Remove-Item -LiteralPath $probe -Force
    Add-Result '输出目录可写' 'OK' $outputDir
}
catch {
    Add-Result '输出目录可写' 'FAIL' "无法写入 $outputDir（是否放在 Program Files？请换到可写目录）"
}

# 6) Community 目录（覆盖包功能需要）
$community = Get-CommunityPath -Explicit $CommunityRoot
if ($community) {
    Add-Result 'Community 目录' 'OK' $community
}
else {
    Add-Result 'Community 目录' 'WARN' '未找到；仅"更新中国机场覆盖"需要，可手动 -CommunityRoot'
}

# 7) 模拟器是否在运行
$running = @(Get-Process -Name FlightSimulator2024, FlightSimulator, FlightSimulator2020 -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
    Add-Result '模拟器状态' 'WARN' "正在运行（PID $($running[0].Id)），运行转换前请完全退出"
}
else {
    Add-Result '模拟器状态' 'OK' '未运行'
}

# 8) 关键文件完整性
$required = @(
    'Convert-DFDv2.ps1',
    'Update-ChinaOverrides.ps1',
    '开始转换.cmd',
    '更新中国机场覆盖.cmd',
    'scripts\dfdv2-to-msfs.js',
    'scripts\build-china-airport-overrides.js',
    'scripts\finalize-msfs-package.js',
    'scripts\validate-msfsxml.ps1',
    'assets\README-CNEN.md',
    'tools\MsfsSceneryOrder\Fix-Msfs2024SceneryOrder.ps1'
)
$missing = @($required | Where-Object { -not (Test-Path -LiteralPath (Join-Path $toolkitRoot $_) -PathType Leaf) })
if ($missing.Count -eq 0) {
    Add-Result '文件完整性' 'OK' "$($required.Count) 项齐全"
}
else {
    Add-Result '文件完整性' 'FAIL' ("缺少: " + ($missing -join ', '))
}

# 输出
Write-Host ('{0,-16} {1,-6} {2}' -f '检查项', '结果', '详情') -ForegroundColor DarkGray
foreach ($row in $results) {
    $color = switch ($row.Level) {
        'OK' { 'Green' }
        'WARN' { 'Yellow' }
        default { 'Red' }
    }
    Write-Host ('{0,-16} {1,-6} {2}' -f $row.Check, $row.Level, $row.Detail) -ForegroundColor $color
}
Write-Host ''

$failCount = @($results | Where-Object { $_.Level -eq 'FAIL' }).Count
$warnCount = @($results | Where-Object { $_.Level -eq 'WARN' }).Count
if ($failCount -eq 0) {
    Write-Host "自检通过（警告 $warnCount 项）。可以按使用教程开始转换。" -ForegroundColor Green
    exit 0
}
else {
    Write-Host "自检发现 $failCount 个问题，请先按上面的详情处理。" -ForegroundColor Red
    exit 1
}
