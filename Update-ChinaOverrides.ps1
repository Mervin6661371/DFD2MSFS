[CmdletBinding()]
param(
    [string]$DonorPackage,
    [string]$CommunityRoot,
    [switch]$KeepWork
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$toolkitRoot = $PSScriptRoot
$outputRoot = Join-Path $toolkitRoot 'output'
$packageName = 'zz-dfdv2-china-airport-overrides'
$outputPackage = Join-Path $outputRoot $packageName
$reportPath = Join-Path $outputRoot 'build-report-china-airport-overrides.json'
$logPath = Join-Path $outputRoot 'china-overrides-update.log'
$backupRoot = Join-Path $outputRoot 'backups'
$node = Join-Path $toolkitRoot 'runtime\node.exe'
$builder = Join-Path $toolkitRoot 'scripts\build-china-airport-overrides.js'
$finalizer = Join-Path $toolkitRoot 'scripts\finalize-msfs-package.js'

function Write-Log {
    param([string]$Message)
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Write-Host $line
    Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
}

function Stop-WithMessage {
    param([string]$Message)
    Write-Log "ERROR: $Message"
    throw $Message
}

function Assert-InsideDirectory {
    param([string]$Child, [string]$Parent)
    $parentFull = [System.IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
    $childFull = [System.IO.Path]::GetFullPath($Child)
    if (-not $childFull.StartsWith(
        $parentFull,
        [System.StringComparison]::OrdinalIgnoreCase
    )) {
        throw "Refusing to write outside the expected directory: $childFull"
    }
}

function Move-ToBackup {
    param([string]$Path, [string]$Label)
    if (-not (Test-Path -LiteralPath $Path)) {
        return $null
    }
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
    Assert-InsideDirectory -Child $backupRoot -Parent $outputRoot
    $destination = Join-Path $backupRoot (
        '{0}-{1}' -f $Label, (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
    )
    Move-Item -LiteralPath $Path -Destination $destination
    return $destination
}

function Get-InstalledPackagesPath {
    $configCandidates = @(
        (Join-Path $env:APPDATA 'Microsoft Flight Simulator 2024\UserCfg.opt'),
        (Join-Path $env:LOCALAPPDATA (
            'Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt'
        )),
        (Join-Path $env:LOCALAPPDATA (
            'Packages\Microsoft.FlightSimulator_8wekyb3d8bbwe\LocalCache\UserCfg.opt'
        ))
    )
    foreach ($config in $configCandidates) {
        if (-not $config) {
            continue
        }
        try {
            if (-not (Test-Path -LiteralPath $config -PathType Leaf)) {
                continue
            }
            $match = Select-String -LiteralPath $config -Pattern (
                '^\s*InstalledPackagesPath\s+"([^"]+)"'
            ) | Select-Object -First 1
            if ($match) {
                return $match.Matches[0].Groups[1].Value
            }
        }
        catch [System.UnauthorizedAccessException] {
            continue
        }
        catch [System.IO.IOException] {
            continue
        }
    }
    return $null
}

function Get-CommunityCandidates {
    param([string]$Explicit)
    $candidates = [System.Collections.Generic.List[string]]::new()
    if ($Explicit) {
        $candidates.Add($Explicit)
    }
    if ($env:MSFS2024_COMMUNITY -and
        (Test-Path -LiteralPath $env:MSFS2024_COMMUNITY -PathType Container)) {
        $candidates.Add($env:MSFS2024_COMMUNITY)
    }
    $installedPath = Get-InstalledPackagesPath
    if ($installedPath) {
        foreach ($name in @('Community', 'Community2024')) {
            $candidate = Join-Path $installedPath $name
            if (Test-Path -LiteralPath $candidate -PathType Container) {
                $candidates.Add($candidate)
            }
        }
    }
    return @($candidates | Select-Object -Unique)
}

function Assert-SimulatorClosed {
    $running = @(
        Get-Process -Name FlightSimulator2024,FlightSimulator,FlightSimulator2020 `
            -ErrorAction SilentlyContinue
    )
    if ($running.Count -gt 0) {
        Stop-WithMessage 'Microsoft Flight Simulator is running. Fully exit it first.'
    }
}

function Assert-PackageLayout {
    param([string]$PackageDir)
    $manifestPath = Join-Path $PackageDir 'manifest.json'
    $layoutPath = Join-Path $PackageDir 'layout.json'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        Stop-WithMessage "manifest.json is missing: $PackageDir"
    }
    if (-not (Test-Path -LiteralPath $layoutPath -PathType Leaf)) {
        Stop-WithMessage "layout.json is missing: $PackageDir"
    }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $layout = Get-Content -LiteralPath $layoutPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.package_order_hint -ne 'CUSTOM_AIRPORT_PATCH') {
        Stop-WithMessage 'The override package has the wrong order hint.'
    }
    foreach ($entry in @($layout.content)) {
        $file = Join-Path $PackageDir ($entry.path -replace '/', '\')
        if (
            -not (Test-Path -LiteralPath $file -PathType Leaf) -or
            (Get-Item -LiteralPath $file).Length -ne [long]$entry.size
        ) {
            Stop-WithMessage "Invalid layout entry: $($entry.path)"
        }
    }
    $files = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -File)
    $total = [long](($files | Measure-Object Length -Sum).Sum)
    if ([long]$manifest.total_package_size -ne $total) {
        Stop-WithMessage 'manifest.json total_package_size is stale.'
    }
    return [pscustomobject]@{
        Files = $files.Count
        BglFiles = @($files | Where-Object Extension -eq '.bgl').Count
        TotalBytes = $total
    }
}

try {
    New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null
    Set-Content -LiteralPath $logPath -Value '' -Encoding UTF8
    Write-Log 'China airport override update started.'
    Assert-SimulatorClosed

    foreach ($file in @($node, $builder, $finalizer)) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            Stop-WithMessage "Toolkit file is missing: $file"
        }
    }

    $communityCandidates = @(Get-CommunityCandidates -Explicit $CommunityRoot)
    if ($communityCandidates.Count -eq 0 -and -not $env:DFDV2_NO_PROMPT) {
        Write-Host ''
        Write-Host '未自动找到 MSFS Community 目录。' -ForegroundColor Yellow
        Write-Host '请粘贴 Community 文件夹的完整路径（例如 E:\MSFS2024\Community），直接回车退出。' -ForegroundColor Yellow
        $manual = Read-Host 'Community 路径'
        if (-not [string]::IsNullOrWhiteSpace($manual)) {
            $manual = $manual.Trim().Trim('"').Trim("'")
            foreach ($name in @('Community', 'Community2024')) {
                $candidate = Join-Path $manual $name
                if (Test-Path -LiteralPath $candidate -PathType Container) {
                    $communityCandidates += $candidate
                }
            }
            if (Test-Path -LiteralPath $manual -PathType Container) {
                $communityCandidates += (Resolve-Path -LiteralPath $manual).Path
            }
            $communityCandidates = @($communityCandidates | Select-Object -Unique)
        }
    }
    if ($communityCandidates.Count -eq 0) {
        Stop-WithMessage (
            'Could not locate Community folders. Pass -CommunityRoot explicitly.'
        )
    }

    if (-not $DonorPackage) {
        $generatedDonor = Join-Path $outputRoot 'dfdv2-msfs2024'
        if (Test-Path -LiteralPath $generatedDonor -PathType Container) {
            $DonorPackage = $generatedDonor
        } else {
            foreach ($candidate in $communityCandidates) {
                $installedDonor = Join-Path $candidate 'dfdv2-msfs2024'
                if (Test-Path -LiteralPath $installedDonor -PathType Container) {
                    $DonorPackage = $installedDonor
                    break
                }
            }
        }
    }
    if (-not $DonorPackage -or -not (
        Test-Path -LiteralPath $DonorPackage -PathType Container
    )) {
        Stop-WithMessage (
            'No current DFDv2 global package was found. Run the global ' +
            'conversion first or pass -DonorPackage explicitly.'
        )
    }
    $DonorPackage = (Resolve-Path -LiteralPath $DonorPackage).Path
    Write-Log "Donor global package: $DonorPackage"

    $env:DFDV2_COMMUNITY_ROOTS = (
        $communityCandidates | ConvertTo-Json -Compress
    )

    if (Test-Path -LiteralPath $outputPackage) {
        $oldOutput = Move-ToBackup -Path $outputPackage -Label $packageName
        Write-Log "Previous generated package backed up to: $oldOutput"
    }
    Write-Log 'Scanning installed airport scenery and merging DFDv2 procedures...'
    & $node $builder $DonorPackage $outputPackage $reportPath
    if ($LASTEXITCODE -ne 0) {
        Stop-WithMessage "Override builder failed with exit code $LASTEXITCODE."
    }
    if (-not (Test-Path -LiteralPath $reportPath -PathType Leaf)) {
        Stop-WithMessage 'Override builder produced no report.'
    }
    $report = Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (@($report.failures).Count -gt 0) {
        $failures = @($report.failures) |
            ForEach-Object { "$($_.packageName): $($_.reason)" }
        Stop-WithMessage "Override build had failures: $($failures -join '; ')"
    }
    if (@($report.skipped).Count -gt 0) {
        $skipped = @($report.skipped) |
            ForEach-Object { "$($_.airport) ($($_.packageName))" }
        Write-Log (
            'Skipped airport identifiers with no DFDv2 counterpart: ' +
            ($skipped -join ', ')
        )
    }
    if ([int]$report.processedRows -le 0) {
        Stop-WithMessage 'No Chinese airport scenery packages were processed.'
    }
    Write-Log (
        "Built {0} override BGLs for {1} unique airports." -f
        $report.processedRows,
        $report.uniqueAirports
    )

    & $node $finalizer $outputPackage CUSTOM_AIRPORT_PATCH
    if ($LASTEXITCODE -ne 0) {
        Stop-WithMessage "Package finalizer failed with exit code $LASTEXITCODE."
    }
    $packageCheck = Assert-PackageLayout -PackageDir $outputPackage
    if ($packageCheck.BglFiles -ne [int]$report.processedRows) {
        Stop-WithMessage 'Override BGL count does not match the build report.'
    }

    Write-Log 'Package generated only; it was NOT installed into Community.'
    Write-Log ("Copy '{0}' into your Community folder manually to install it." -f $outputPackage)

    Write-Log "Completed successfully: $outputPackage"
    Write-Log "Build report: $reportPath"
    if (-not $KeepWork) {
        Remove-Item Env:\DFDV2_COMMUNITY_ROOTS -ErrorAction SilentlyContinue
    }
    exit 0
}
catch {
    Write-Log "FAILED: $($_.Exception.Message)"
    Write-Host ''
    Write-Host 'Previous packages remain available in output\backups.' `
        -ForegroundColor Yellow
    Write-Host "Log: $logPath"
    exit 1
}
