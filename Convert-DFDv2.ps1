[CmdletBinding()]
param(
    [string]$InputDb,
    [string]$SdkRoot = $env:MSFS_SDK_ROOT,
    [string]$ExcludeAirports,
    [switch]$SourcesOnly,
    [switch]$KeepWork,
    [int]$CompileTimeoutSeconds = 1800
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$toolkitRoot = $PSScriptRoot
$inputRoot = Join-Path $toolkitRoot 'input'
$outputRoot = Join-Path $toolkitRoot 'output'
$workDir = Join-Path $outputRoot '.work'
$backupRoot = Join-Path $outputRoot 'backups'
$logPath = Join-Path $outputRoot 'last-run.log'
$packageName = 'dfdv2-msfs2024'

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
    param(
        [string]$Child,
        [string]$Parent
    )
    $parentFull = [System.IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
    $childFull = [System.IO.Path]::GetFullPath($Child)
    if (-not $childFull.StartsWith(
        $parentFull,
        [System.StringComparison]::OrdinalIgnoreCase
    )) {
        throw "Refusing to write outside the expected directory: $childFull"
    }
}

function Get-RelativeFilePath {
    param(
        [string]$BaseDirectory,
        [string]$FilePath
    )
    $baseFull = [System.IO.Path]::GetFullPath(
        $BaseDirectory
    ).TrimEnd('\') + '\'
    $fileFull = [System.IO.Path]::GetFullPath($FilePath)
    if (-not $fileFull.StartsWith(
        $baseFull,
        [System.StringComparison]::OrdinalIgnoreCase
    )) {
        throw "File is outside the expected directory: $fileFull"
    }
    return $fileFull.Substring($baseFull.Length).Replace('\', '/')
}

function Find-Node {
    $candidates = @(
        (Join-Path $toolkitRoot 'runtime\node.exe'),
        (Join-Path $env:ProgramFiles 'nodejs\node.exe')
    )
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($command) {
        $candidates += $command.Source
    }
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    Stop-WithMessage 'Node.js runtime was not found. Keep runtime\node.exe in this toolkit.'
}

function Test-SdkRoot {
    param([string]$Root)
    if (-not $Root) {
        return $false
    }
    $tool = Join-Path $Root 'Tools\Bin\fspackagetool.exe'
    $schema = Join-Path $Root 'Tools\Bin\bglcomp.xsd'
    return (
        (Test-Path -LiteralPath $tool -PathType Leaf) -and
        (Test-Path -LiteralPath $schema -PathType Leaf)
    )
}

function Find-SdkRootUnder {
    param([string]$Path)
    if (-not $Path) { return $null }
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return $null }
    if (Test-SdkRoot $Path) { return (Resolve-Path -LiteralPath $Path).Path }
    foreach ($sub in Get-ChildItem -LiteralPath $Path -Directory -ErrorAction SilentlyContinue) {
        if (Test-SdkRoot $sub.FullName) { return $sub.FullName }
    }
    return $null
}

function Resolve-SdkRoot {
    param([string]$Requested)
    $candidates = @(
        $Requested,
        $env:MSFS_SDK_ROOT,
        $env:MSFS_SDK,
        'C:\MSFS 2024 SDK',
        'D:\MSFS 2024 SDK',
        'E:\MSFS 2024 SDK',
        'F:\MSFS 2024 SDK',
        'G:\MSFS 2024 SDK',
        'C:\MSFS SDK',
        'D:\MSFS SDK',
        'E:\MSFS SDK',
        'F:\MSFS SDK',
        'G:\MSFS SDK'
    )
    foreach ($candidate in $candidates) {
        if (-not $candidate) {
            continue
        }
        if (Test-SdkRoot $candidate) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
        $toolsBin = Join-Path $candidate 'Tools\Bin'
        if (Test-SdkRoot (Split-Path -Parent (Split-Path -Parent $toolsBin))) {
            return (Resolve-Path -LiteralPath (
                Split-Path -Parent (Split-Path -Parent $toolsBin)
            )).Path
        }
    }

    # 自动扫描：各固定磁盘根目录、Program Files、用户目录
    $scanRoots = @()
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        if ($drive.Root -match '^[A-Za-z]:\\$') {
            $scanRoots += $drive.Root
        }
    }
    $scanRoots += @(
        (Join-Path $env:ProgramFiles 'MSFS 2024 SDK'),
        (Join-Path $env:ProgramFiles 'MSFS SDK'),
        $env:ProgramFiles,
        ${env:ProgramFiles(x86)},
        $env:USERPROFILE,
        (Join-Path $env:USERPROFILE 'Downloads')
    ) | Where-Object { $_ }

    foreach ($root in $scanRoots) {
        if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
        $found = Find-SdkRootUnder -Path $root
        if ($found) {
            return $found
        }
    }

    # 找不到时让用户粘贴
    if (-not $env:DFDV2_NO_PROMPT) {
        Write-Host ''
        Write-Host '未自动找到 MSFS 2024 SDK。' -ForegroundColor Yellow
        Write-Host '请输入 SDK 根目录（包含 Tools\Bin\fspackagetool.exe 的那一层），' -ForegroundColor Yellow
        Write-Host '例如 C:\MSFS 2024 SDK 或 D:\Tools\MSFS 2024 SDK，直接回车退出。' -ForegroundColor Yellow
        $manual = Read-Host 'SDK 路径'
        if (-not [string]::IsNullOrWhiteSpace($manual)) {
            $manual = $manual.Trim().Trim('"').Trim("'")
            if (Test-SdkRoot $manual) {
                return (Resolve-Path -LiteralPath $manual).Path
            }
            $toolsBin = Join-Path $manual 'Tools\Bin'
            if (Test-SdkRoot (Split-Path -Parent (Split-Path -Parent $toolsBin))) {
                return (Resolve-Path -LiteralPath (Split-Path -Parent (
                    Split-Path -Parent $toolsBin
                ))).Path
            }
            Stop-WithMessage (
                "这个目录里没有 Tools\Bin\fspackagetool.exe 和 bglcomp.xsd: $manual"
            )
        }
    }

    Stop-WithMessage (
        'MSFS 2024 SDK was not found. Install it or pass -SdkRoot ' +
        '"<path containing Tools\Bin\fspackagetool.exe>".'
    )
}

function Assert-SimulatorClosed {
    $names = @('FlightSimulator2024', 'FlightSimulator', 'FlightSimulator2020')
    $running = @()
    foreach ($name in $names) {
        $running += @(Get-Process -Name $name -ErrorAction SilentlyContinue)
    }
    if ($running.Count -gt 0) {
        Stop-WithMessage (
            'Microsoft Flight Simulator is running. Fully exit it before ' +
            'conversion so fspackagetool.exe does not wait for the game.'
        )
    }
}

function Remove-WorkDirectory {
    if (Test-Path -LiteralPath $workDir) {
        Assert-InsideDirectory -Child $workDir -Parent $outputRoot
        Remove-Item -LiteralPath $workDir -Recurse -Force
    }
}

function Move-ToBackup {
    param(
        [string]$Path,
        [string]$Label
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        return $null
    }
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
    Assert-InsideDirectory -Child $backupRoot -Parent $outputRoot
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    $destination = Join-Path $backupRoot "$Label-$stamp"
    Move-Item -LiteralPath $Path -Destination $destination
    return $destination
}

function Assert-PackageLayout {
    param([string]$PackageDir)
    $manifestPath = Join-Path $PackageDir 'manifest.json'
    $layoutPath = Join-Path $PackageDir 'layout.json'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        Stop-WithMessage "Compiled package has no manifest.json: $PackageDir"
    }
    if (-not (Test-Path -LiteralPath $layoutPath -PathType Leaf)) {
        Stop-WithMessage "Compiled package has no layout.json: $PackageDir"
    }

    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $layout = Get-Content -LiteralPath $layoutPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.package_order_hint -ne 'CUSTOM_NAVDATA') {
        Stop-WithMessage 'manifest.json has the wrong package_order_hint.'
    }

    $entries = @($layout.content)
    foreach ($entry in $entries) {
        if (
            [System.IO.Path]::IsPathRooted($entry.path) -or
            $entry.path.Split('/') -contains '..'
        ) {
            Stop-WithMessage "Unsafe layout path: $($entry.path)"
        }
        $filePath = Join-Path $PackageDir ($entry.path -replace '/', '\')
        if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
            Stop-WithMessage "layout.json references a missing file: $($entry.path)"
        }
        $actualSize = (Get-Item -LiteralPath $filePath).Length
        if ($actualSize -ne [long]$entry.size) {
            Stop-WithMessage "layout.json size mismatch: $($entry.path)"
        }
    }

    $files = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -File)
    $actualTotal = [long](($files | Measure-Object Length -Sum).Sum)
    if ([long]$manifest.total_package_size -ne $actualTotal) {
        Stop-WithMessage 'manifest.json total_package_size is stale.'
    }
    $bglFiles = @($files | Where-Object Extension -eq '.bgl')
    if ($bglFiles.Count -eq 0) {
        Stop-WithMessage 'Compiled package contains no BGL files.'
    }

    return [pscustomobject]@{
        Files = $files.Count
        BglFiles = $bglFiles.Count
        TotalBytes = $actualTotal
        LayoutEntries = $entries.Count
    }
}

function Test-CopiedPackage {
    param(
        [string]$Source,
        [string]$Destination
    )
    $sourceFiles = @(Get-ChildItem -LiteralPath $Source -Recurse -File)
    $destinationFiles = @(Get-ChildItem -LiteralPath $Destination -Recurse -File)
    if ($sourceFiles.Count -ne $destinationFiles.Count) {
        return $false
    }
    $sourceMap = @{}
    foreach ($file in $sourceFiles) {
        $relative = Get-RelativeFilePath `
            -BaseDirectory $Source `
            -FilePath $file.FullName
        $sourceMap[$relative] = $file.Length
    }
    foreach ($file in $destinationFiles) {
        $relative = Get-RelativeFilePath `
            -BaseDirectory $Destination `
            -FilePath $file.FullName
        if (
            -not $sourceMap.ContainsKey($relative) -or
            [long]$sourceMap[$relative] -ne $file.Length
        ) {
            return $false
        }
    }
    return $true
}

function Publish-Package {
    param(
        [string]$SourcePackage,
        [string]$Destination
    )
    $stageName = ".$packageName-publishing-$([guid]::NewGuid().ToString('N'))"
    $stage = Join-Path $outputRoot $stageName
    $backup = $null
    Assert-InsideDirectory -Child $stage -Parent $outputRoot
    try {
        Copy-Item -LiteralPath $SourcePackage -Destination $stage -Recurse
        if (-not (Test-CopiedPackage -Source $SourcePackage -Destination $stage)) {
            Stop-WithMessage 'Published package staging copy is incomplete.'
        }
        $backup = Move-ToBackup -Path $Destination -Label $packageName
        if ($backup) {
            Write-Log "Previous generated package backed up to: $backup"
        }
        Move-Item -LiteralPath $stage -Destination $Destination
        $null = Assert-PackageLayout -PackageDir $Destination
    }
    catch {
        if (Test-Path -LiteralPath $stage) {
            Remove-Item -LiteralPath $stage -Recurse -Force
        }
        if (
            $backup -and
            -not (Test-Path -LiteralPath $Destination) -and
            (Test-Path -LiteralPath $backup)
        ) {
            Move-Item -LiteralPath $backup -Destination $Destination
            Write-Log 'Restored the previous generated package after failure.'
        }
        throw
    }
}

try {
    New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null
    Set-Content -LiteralPath $logPath -Value '' -Encoding UTF8
    Write-Log 'DFDv2 to MSFS 2024 conversion started.'

    if (-not $InputDb) {
        $sources = @(
            Get-ChildItem -LiteralPath $inputRoot -File -Recurse |
                Where-Object Extension -eq '.s3db'
        )
        if ($sources.Count -eq 0) {
            Stop-WithMessage "No .s3db file found in: $inputRoot"
        }
        if ($sources.Count -gt 1) {
            Stop-WithMessage (
                'More than one .s3db file was found. Keep only the current ' +
                'database in input, or pass -InputDb explicitly.'
            )
        }
        $InputDb = $sources[0].FullName
    }
    if (-not (Test-Path -LiteralPath $InputDb -PathType Leaf)) {
        Stop-WithMessage "DFDv2 database does not exist: $InputDb"
    }
    $InputDb = (Resolve-Path -LiteralPath $InputDb).Path
    if ([System.IO.Path]::GetExtension($InputDb) -ne '.s3db') {
        Stop-WithMessage 'The input database must use the .s3db extension.'
    }

    if (-not $SourcesOnly) {
        Assert-SimulatorClosed
    }

    $node = Find-Node
    $nodeVersion = (& $node --version).Trim()
    $nodeMajor = [int](($nodeVersion.TrimStart('v') -split '\.')[0])
    if ($nodeMajor -lt 22) {
        Stop-WithMessage "Node.js 22 or newer is required; found $nodeVersion."
    }
    Write-Log "Input: $InputDb"
    Write-Log "Node.js: $nodeVersion"

    Remove-WorkDirectory
    New-Item -ItemType Directory -Path $workDir | Out-Null
    Assert-InsideDirectory -Child $workDir -Parent $outputRoot

    $converter = Join-Path $toolkitRoot 'scripts\dfdv2-to-msfs.js'
    $finalizer = Join-Path $toolkitRoot 'scripts\finalize-msfs-package.js'
    $validator = Join-Path $toolkitRoot 'scripts\validate-msfsxml.ps1'
    foreach ($script in @($converter, $finalizer, $validator)) {
        if (-not (Test-Path -LiteralPath $script -PathType Leaf)) {
            Stop-WithMessage "Toolkit script is missing: $script"
        }
    }

    $excludedAirports = [System.Collections.Generic.List[string]]::new()
    $excludeFile = Join-Path $toolkitRoot 'exclude-airports.txt'
    if (Test-Path -LiteralPath $excludeFile -PathType Leaf) {
        foreach ($line in Get-Content -LiteralPath $excludeFile) {
            $value = $line.Trim().ToUpperInvariant()
            if ($value -and -not $value.StartsWith('#')) {
                $excludedAirports.Add($value)
            }
        }
    }
    if ($ExcludeAirports) {
        foreach ($value in $ExcludeAirports.Split(',')) {
            $identifier = $value.Trim().ToUpperInvariant()
            if ($identifier) {
                $excludedAirports.Add($identifier)
            }
        }
    }
    $excludedAirports = @(
        $excludedAirports |
            Where-Object { $_ } |
            Sort-Object -Unique
    )

    $converterArgs = @($converter, $InputDb, $workDir)
    if ($excludedAirports.Count -gt 0) {
        Write-Log "Excluding airport overrides: $($excludedAirports -join ', ')"
        $converterArgs += @(
            '--exclude-airports',
            ($excludedAirports -join ',')
        )
    }
    Write-Log 'Generating QMID 4/7 MSFS XML sources...'
    & $node @converterArgs
    if ($LASTEXITCODE -ne 0) {
        Stop-WithMessage "Converter failed with exit code $LASTEXITCODE."
    }

    $metadataPath = Join-Path $workDir 'cycle.json'
    $metadata = Get-Content -LiteralPath $metadataPath -Raw -Encoding UTF8 | ConvertFrom-Json
    Write-Log (
        "Detected AIRAC {0}, effective {1} to {2}." -f
        $metadata.cycle.cycle,
        $metadata.cycle.effectiveFrom,
        $metadata.cycle.effectiveTo
    )

    $resolvedSdk = Resolve-SdkRoot -Requested $SdkRoot
    $sdkVersionPath = Join-Path $resolvedSdk 'version.txt'
    $sdkVersion = 'unknown'
    if (Test-Path -LiteralPath $sdkVersionPath -PathType Leaf) {
        $sdkVersion = (Get-Content -LiteralPath $sdkVersionPath -TotalCount 1).Trim()
    }
    Write-Log "MSFS SDK $sdkVersion`: $resolvedSdk"

    $schemaPath = Join-Path $resolvedSdk 'Tools\Bin\bglcomp.xsd'
    $xmlRoot = Join-Path $workDir 'PackageSources\navdata'
    Write-Log 'Validating generated XML against bglcomp.xsd...'
    $powerShellPath = (Get-Process -Id $PID).Path
    & $powerShellPath `
        -NoProfile `
        -ExecutionPolicy Bypass `
        -File $validator `
        -XmlRoot $xmlRoot `
        -SchemaPath $schemaPath
    if ($LASTEXITCODE -ne 0) {
        Stop-WithMessage 'MSFS XML schema validation failed.'
    }

    if ($SourcesOnly) {
        Write-Log "Sources-only build completed: $workDir"
        return
    }

    Assert-SimulatorClosed
    $packageTool = Join-Path $resolvedSdk 'Tools\Bin\fspackagetool.exe'
    $definition = Join-Path $workDir 'project.xml'
    $packagesDir = Join-Path $workDir 'Packages'
    $packageOutputParent = $workDir
    $stdoutPath = Join-Path $workDir 'fspackagetool.stdout.txt'
    $stderrPath = Join-Path $workDir 'fspackagetool.stderr.txt'
    Write-Log 'Compiling native BGL package with fspackagetool.exe...'
    Write-Log (
        'Note: the SDK compiler may launch the Microsoft Flight Simulator ' +
        'executable as its build host. Keep it running until compilation ' +
        'finishes; it closes itself afterwards.'
    )
    $compileStartedAt = Get-Date
    $packageArguments = @(
        "`"$definition`"",
        '-outputdir',
        "`"$packageOutputParent`"",
        '-nopause'
    )
    $process = Start-Process `
        -FilePath $packageTool `
        -ArgumentList $packageArguments `
        -WorkingDirectory $workDir `
        -RedirectStandardOutput $stdoutPath `
        -RedirectStandardError $stderrPath `
        -WindowStyle Hidden `
        -PassThru

    if (-not $process.WaitForExit($CompileTimeoutSeconds * 1000)) {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        Stop-WithMessage (
            "BGL compilation exceeded $CompileTimeoutSeconds seconds."
        )
    }
    $process.Refresh()
    $compileExitCode = $null
    try {
        $compileExitCode = $process.ExitCode
    }
    catch {
        $compileExitCode = $null
    }
    if ($null -ne $compileExitCode -and $compileExitCode -ne 0) {
        $stderr = Get-Content -LiteralPath $stderrPath -Raw -ErrorAction SilentlyContinue
        Stop-WithMessage (
            "fspackagetool.exe failed with exit code $compileExitCode. $stderr"
        )
    }
    if ($null -eq $compileExitCode) {
        Write-Log (
            'fspackagetool.exe reported no exit code; verifying the ' +
            'produced package instead of aborting.'
        )
    }

    $compiledPackage = $null
    $compileDeadline = (Get-Date).AddSeconds($CompileTimeoutSeconds)
    $lastProgress = Get-Date
    $firstSeenDeadAt = $null
    while (-not $compiledPackage) {
        $candidates = @(
            (Join-Path $packagesDir $packageName),
            (Join-Path $packagesDir "Packages\$packageName")
        )
        foreach ($candidate in $candidates) {
            if (
                (Test-Path -LiteralPath $candidate -PathType Container) -and
                (Test-Path -LiteralPath (Join-Path $candidate 'manifest.json') -PathType Leaf) -and
                (Test-Path -LiteralPath (Join-Path $candidate 'bglIndex.bout') -PathType Leaf)
            ) {
                $compiledPackage = $candidate
                break
            }
        }
        if ($compiledPackage) {
            break
        }

        $now = Get-Date
        if ($now -ge $compileDeadline) {
            Stop-WithMessage (
                "BGL compilation produced no package within $CompileTimeoutSeconds seconds. " +
                'Check output\last-run.log and BuilderLogError.txt.'
            )
        }

        $toolAlive = $null -ne (
            Get-Process -Id $process.Id -ErrorAction SilentlyContinue
        )
        if (-not $toolAlive) {
            if ($null -eq $firstSeenDeadAt) {
                $firstSeenDeadAt = $now
            }
            elseif (($now - $firstSeenDeadAt).TotalSeconds -ge 15) {
                $stderrTail = ''
                if (Test-Path -LiteralPath $stderrPath -PathType Leaf) {
                    $stderrTail = (
                        Get-Content -LiteralPath $stderrPath -Raw `
                            -ErrorAction SilentlyContinue
                    )
                }
                Stop-WithMessage (
                    'fspackagetool.exe exited without producing the package. ' +
                    'This usually happens when the simulator build host was ' +
                    "closed before compilation finished. $stderrTail"
                )
            }
        }
        else {
            $firstSeenDeadAt = $null
        }

        if (($now - $lastProgress).TotalSeconds -ge 30) {
            Write-Log (
                'Waiting for compiled package... {0:N0}s elapsed' -f
                ($now - $compileStartedAt).TotalSeconds
            )
            $lastProgress = $now
        }
        Start-Sleep -Seconds 2
    }

    $compiledBglCount = @(
        Get-ChildItem -LiteralPath (Join-Path $compiledPackage 'scenery') `
            -Filter '*.bgl' -File -ErrorAction SilentlyContinue
    ).Count
    if ($compiledBglCount -eq 0) {
        Stop-WithMessage 'The compiled package contains no BGL files.'
    }
    Write-Log (
        "Compiled package detected: $compiledPackage ($compiledBglCount BGL files)"
    )

    $errorsPath = Join-Path $workDir '_PackageInt\_RPTErrors.xml'
    if (Test-Path -LiteralPath $errorsPath -PathType Leaf) {
        [xml]$buildErrors = Get-Content -LiteralPath $errorsPath -Raw
        $errorNodes = @($buildErrors.SelectNodes('//*[local-name()="Error"]'))
        if ($errorNodes.Count -gt 0) {
            Stop-WithMessage "SDK reported $($errorNodes.Count) build error(s)."
        }
    }

    $readmeTemplates = @(
        Get-ChildItem -LiteralPath (Join-Path $toolkitRoot 'assets') `
            -Filter 'README*.md' -File
    )
    if ($readmeTemplates.Count -eq 0) {
        Stop-WithMessage 'The package README template is missing.'
    }
    $readmeTemplatePath = $readmeTemplates[0].FullName
    $readme = Get-Content -LiteralPath $readmeTemplatePath -Raw -Encoding UTF8
    $replacements = @{
        '{{AIRAC}}' = [string]$metadata.cycle.cycle
        '{{EFFECTIVE_FROM}}' = [string]$metadata.cycle.effectiveFrom
        '{{EFFECTIVE_TO}}' = [string]$metadata.cycle.effectiveTo
        '{{DATASET_VERSION}}' = [string]$metadata.cycle.datasetVersion
        '{{AIRPORTS}}' = [string]$metadata.counts.airports
        '{{RUNWAYS}}' = [string]$metadata.counts.runways
        '{{ILS}}' = [string]$metadata.counts.ils
        '{{SIDS}}' = [string]$metadata.counts.departures
        '{{STARS}}' = [string]$metadata.counts.arrivals
        '{{APPROACHES}}' = [string]$metadata.counts.approaches
        '{{VORS}}' = [string]$metadata.counts.vors
        '{{NDBS}}' = [string]$metadata.counts.ndbs
        '{{WAYPOINTS}}' = [string]$metadata.counts.waypoints
        '{{ROUTES}}' = [string]$metadata.counts.routes
        '{{EXCLUDED_AIRPORTS}}' = if (
            @($metadata.filters.exclude).Count -gt 0
        ) {
            @($metadata.filters.exclude) -join ', '
        } else {
            'None'
        }
    }
    foreach ($key in $replacements.Keys) {
        $readme = $readme.Replace($key, $replacements[$key])
    }
    Set-Content `
        -LiteralPath (Join-Path $compiledPackage 'README-中文.md') `
        -Value $readme `
        -Encoding UTF8

    Write-Log 'Finalizing manifest.json, layout.json and package size...'
    & $node $finalizer $compiledPackage
    if ($LASTEXITCODE -ne 0) {
        Stop-WithMessage "Package finalizer failed with exit code $LASTEXITCODE."
    }

    $packageCheck = Assert-PackageLayout -PackageDir $compiledPackage
    $finalOutput = Join-Path $outputRoot $packageName
    Publish-Package -SourcePackage $compiledPackage -Destination $finalOutput

    $report = [ordered]@{
        generatedAt = (Get-Date).ToString('o')
        source = $InputDb
        sourceSha256 = (Get-FileHash -LiteralPath $InputDb -Algorithm SHA256).Hash
        sdkRoot = $resolvedSdk
        sdkVersion = $sdkVersion
        airac = [string]$metadata.cycle.cycle
        effectiveFrom = [string]$metadata.cycle.effectiveFrom
        effectiveTo = [string]$metadata.cycle.effectiveTo
        datasetVersion = [string]$metadata.cycle.datasetVersion
        counts = $metadata.counts
        bglFiles = $packageCheck.BglFiles
        packageFiles = $packageCheck.Files
        totalBytes = $packageCheck.TotalBytes
        packageDirectory = $finalOutput
        excludedAirports = @($metadata.filters.exclude)
    }
    $reportPath = Join-Path $outputRoot (
        "build-report-AIRAC-$($metadata.cycle.cycle).json"
    )
    $report | ConvertTo-Json -Depth 8 |
        Set-Content -LiteralPath $reportPath -Encoding UTF8


    Write-Log (
        "SUCCESS: $finalOutput ({0} BGL, {1} files, {2} bytes)." -f
        $packageCheck.BglFiles,
        $packageCheck.Files,
        $packageCheck.TotalBytes
    )
    Write-Log "Build report: $reportPath"

    if (-not $KeepWork) {
        Remove-WorkDirectory
        Write-Log 'Temporary work directory removed.'
    }
    exit 0
}
catch {
    Write-Log "FAILED: $($_.Exception.Message)"
    Write-Host ''
    Write-Host 'Temporary files were kept for inspection:' -ForegroundColor Yellow
    Write-Host "  $workDir"
    Write-Host "  $logPath"
    exit 1
}
