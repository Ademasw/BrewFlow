[CmdletBinding()]
param(
    [switch]$Rebuild,
    [switch]$Dev,
    [switch]$Open,
    [switch]$KeepDb
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root ".local"
$dataDir = Join-Path $localDir "pgdata"
$pgLog = Join-Path $localDir "pg.log"
$backendDir = Join-Path $root "backend"
$webDir = Join-Path $root "web"
$jarPath = Join-Path $backendDir "target\brewflow-backend-0.3.2-SNAPSHOT.jar"
$pgBin = if ($env:PG_BIN) { $env:PG_BIN } else { "C:\Program Files\PostgreSQL\18\bin" }
$dbPort = if ($env:BREWFLOW_DB_PORT) { $env:BREWFLOW_DB_PORT } else { "55432" }

$pgCtl = Join-Path $pgBin "pg_ctl.exe"
$initdb = Join-Path $pgBin "initdb.exe"
$psql = Join-Path $pgBin "psql.exe"
$createdb = Join-Path $pgBin "createdb.exe"

function Test-PortOpen {
    param([string]$HostName, [int]$Port)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect($HostName, $Port, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne(300)) {
            return $false
        }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Test-Http200 {
    param([string]$Url)
    try {
        $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Show-LogTail {
    param([string]$Label, [string[]]$Paths)
    Write-Host "--- $Label logs (last 30 lines) ---" -ForegroundColor Yellow
    foreach ($p in $Paths) {
        if (Test-Path $p) {
            $lines = Get-Content -Path $p -Tail 30 -ErrorAction SilentlyContinue
            if ($lines) {
                Write-Host "[$p]" -ForegroundColor DarkGray
                $lines | ForEach-Object { Write-Host $_ }
            }
        }
    }
}

function Stop-ProcessTree {
    param([System.Diagnostics.Process]$Proc)
    if ($null -eq $Proc) {
        return
    }
    try {
        if (-not $Proc.HasExited) {
            $prevPref = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & taskkill.exe /PID $Proc.Id /T /F 2>$null | Out-Null
            $ErrorActionPreference = $prevPref
        }
    } catch {
        # ignore already exited
    }
}

function Get-PgRunning {
    param([string]$PgCtlExe, [string]$PgDataDir)
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $PgCtlExe -D $PgDataDir status 1>$null 2>$null
        return ($LASTEXITCODE -eq 0)
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

# 1. Verify required tools and free ports
foreach ($exe in @($pgCtl, $initdb, $psql, $createdb)) {
    if (-not (Test-Path $exe)) {
        throw "PostgreSQL 18 tool not found: $exe (set PG_BIN if installed elsewhere)."
    }
}
foreach ($cmd in @("java", "node")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "Required command '$cmd' was not found in PATH."
    }
}

if (Test-PortOpen -HostName "127.0.0.1" -Port 8080) {
    throw "Port 8080 is already in use. Stop the existing backend process and try again."
}
if (Test-PortOpen -HostName "127.0.0.1" -Port 3000) {
    throw "Port 3000 is already in use. Stop the existing web process and try again."
}

# 2. Ensure local PostgreSQL 18 cluster is running and databases exist
if (-not (Test-Path $localDir)) {
    New-Item -ItemType Directory -Path $localDir | Out-Null
}

if (-not (Test-Path (Join-Path $dataDir "PG_VERSION"))) {
    Write-Host "[1/4] Initializing local PostgreSQL 18 cluster in .local\pgdata..."
    & $initdb -D $dataDir -U postgres -A trust -E UTF8 --locale=C | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "initdb failed with exit code $LASTEXITCODE."
    }
}

if (-not (Get-PgRunning -PgCtlExe $pgCtl -PgDataDir $dataDir)) {
    Write-Host "[1/4] Starting PostgreSQL 18 on 127.0.0.1:$dbPort..."
    # Do not pipe pg_ctl start to Out-Null: postgres.exe inherits the stdout pipe and causes PowerShell to hang.
    & $pgCtl -D $dataDir -o "-p $dbPort -c listen_addresses=127.0.0.1" -l $pgLog -w start
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to start PostgreSQL 18. See $pgLog"
    }
} else {
    Write-Host "[1/4] PostgreSQL 18 is already running."
}

foreach ($db in @("brewflow", "brewflow_test")) {
    $exists = (& $psql -h 127.0.0.1 -p $dbPort -U postgres -tAc "select 1 from pg_database where datname='$db'").Trim()
    if ($exists -ne "1") {
        Write-Host "Creating database '$db'..."
        & $createdb -h 127.0.0.1 -p $dbPort -U postgres $db
        if ($LASTEXITCODE -ne 0) {
            throw "createdb '$db' failed with exit code $LASTEXITCODE."
        }
    }
}

# 3. Build backend/web if artifacts are missing or -Rebuild is set
if ($Rebuild -or -not (Test-Path $jarPath)) {
    Write-Host "[2/4] Building backend jar..."
    Push-Location $backendDir
    try {
        & .\mvnw.cmd package -DskipTests
        if ($LASTEXITCODE -ne 0) {
            throw "Backend build failed with exit code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[2/4] Backend jar is ready."
}

if (-not (Test-Path (Join-Path $webDir "node_modules"))) {
    Write-Host "[3/4] Installing frontend dependencies (npm ci)..."
    Push-Location $webDir
    try {
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) {
            throw "npm ci failed with exit code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }
}

# The admin "retrain ML" button runs analytics\run_pipeline.py with analytics\.venv; without it the backend
# falls back to the system python, which lacks psycopg and pyspark.
$analyticsDir = Join-Path $root "analytics"
$venvPython = Join-Path $analyticsDir ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    if (Get-Command "py" -ErrorAction SilentlyContinue) {
        Write-Host "[3/4] Creating analytics\.venv (Python 3.12, PySpark; one-time, a few minutes)..."
        & py -3.12 -m venv (Join-Path $analyticsDir ".venv")
        if ($LASTEXITCODE -eq 0) {
            & $venvPython -m pip install -q --disable-pip-version-check -r (Join-Path $analyticsDir "requirements.txt")
        }
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Analytics environment was not created; the ML retrain button will not work." -ForegroundColor Yellow
        }
    } else {
        Write-Host "Python launcher 'py' not found; skipping analytics\.venv. The ML retrain button will not work." -ForegroundColor Yellow
    }
}

$nextBuildId = Join-Path $webDir ".next\BUILD_ID"
if (-not $Dev -and ($Rebuild -or -not (Test-Path $nextBuildId))) {
    Write-Host "[3/4] Building frontend (npm run build)..."
    Push-Location $webDir
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) {
            throw "Frontend build failed with exit code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[3/4] Frontend is ready."
}

# 4. Launch backend and frontend, wait for readiness, and supervise until Ctrl+C
$backendOut = Join-Path $localDir "backend.out.log"
$backendErr = Join-Path $localDir "backend.err.log"
$webOut = Join-Path $localDir "web.out.log"
$webErr = Join-Path $localDir "web.err.log"

$prevAppMode = $env:APP_MODE
$prevCookieSecure = $env:COOKIE_SECURE
$prevDbUrl = $env:BREWFLOW_DB_URL

$backendProc = $null
$webProc = $null

try {
    $env:APP_MODE = if ($env:APP_MODE) { $env:APP_MODE } else { "TRAINING" }
    $env:COOKIE_SECURE = if ($env:COOKIE_SECURE) { $env:COOKIE_SECURE } else { "false" }
    if (-not $env:BREWFLOW_DB_URL -and $dbPort -ne "55432") {
        $env:BREWFLOW_DB_URL = "jdbc:postgresql://127.0.0.1:$dbPort/brewflow"
    }

    Write-Host "[4/4] Starting backend (APP_MODE=$($env:APP_MODE)) and web..."
    $backendProc = Start-Process -FilePath "java" `
        -ArgumentList @("-jar", $jarPath) `
        -WorkingDirectory $root `
        -NoNewWindow -PassThru `
        -RedirectStandardOutput $backendOut `
        -RedirectStandardError $backendErr

    $backendReady = $false
    for ($i = 0; $i -lt 60; $i++) {
        if ($backendProc.HasExited) {
            Show-LogTail -Label "Backend" -Paths @($backendOut, $backendErr)
            throw "Backend exited prematurely with code $($backendProc.ExitCode)."
        }
        if (Test-Http200 -Url "http://127.0.0.1:8080/actuator/health/readiness") {
            $backendReady = $true
            break
        }
        Start-Sleep -Seconds 1
    }
    if (-not $backendReady) {
        Show-LogTail -Label "Backend" -Paths @($backendOut, $backendErr)
        throw "Backend did not become ready on port 8080 within 60 seconds."
    }

    $nextCmd = if ($Dev) { "dev" } else { "start" }
    $webProc = Start-Process -FilePath "node" `
        -ArgumentList @(".\node_modules\next\dist\bin\next", $nextCmd) `
        -WorkingDirectory $webDir `
        -NoNewWindow -PassThru `
        -RedirectStandardOutput $webOut `
        -RedirectStandardError $webErr

    $webReady = $false
    for ($i = 0; $i -lt 45; $i++) {
        if ($webProc.HasExited) {
            Show-LogTail -Label "Web" -Paths @($webOut, $webErr)
            throw "Web server exited prematurely with code $($webProc.ExitCode)."
        }
        if (Test-Http200 -Url "http://127.0.0.1:3000/login") {
            $webReady = $true
            break
        }
        Start-Sleep -Seconds 1
    }
    if (-not $webReady) {
        Show-LogTail -Label "Web" -Paths @($webOut, $webErr)
        throw "Web server did not become ready on port 3000 within 45 seconds."
    }

    Write-Host ""
    Write-Host "BrewFlow is running:" -ForegroundColor Green
    Write-Host "  App:     http://localhost:3000"
    Write-Host "  Swagger: http://localhost:8080/swagger-ui.html"
    Write-Host "  DB:      127.0.0.1:$dbPort (brewflow)"
    Write-Host "  Mode:    $($env:APP_MODE)"
    Write-Host "  Logs:    .local\backend.*.log, .local\web.*.log, .local\pg.log"
    Write-Host "Press Ctrl+C to stop." -ForegroundColor Cyan

    if ($Open) {
        Start-Process "http://localhost:3000"
    }

    while ($true) {
        Start-Sleep -Seconds 1
        if ($backendProc.HasExited) {
            Show-LogTail -Label "Backend" -Paths @($backendOut, $backendErr)
            throw "Backend stopped unexpectedly (exit code $($backendProc.ExitCode))."
        }
        if ($webProc.HasExited) {
            Show-LogTail -Label "Web" -Paths @($webOut, $webErr)
            throw "Web server stopped unexpectedly (exit code $($webProc.ExitCode))."
        }
    }
} finally {
    Write-Host ""
    Write-Host "Stopping BrewFlow..."
    Stop-ProcessTree -Proc $webProc
    Stop-ProcessTree -Proc $backendProc

    if (-not $KeepDb) {
        if (Get-PgRunning -PgCtlExe $pgCtl -PgDataDir $dataDir) {
            $prevPref = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                & $pgCtl -D $dataDir -w stop
            } finally {
                $ErrorActionPreference = $prevPref
            }
        }
    }

    if ($null -eq $prevAppMode) { Remove-Item Env:APP_MODE -ErrorAction SilentlyContinue } else { $env:APP_MODE = $prevAppMode }
    if ($null -eq $prevCookieSecure) { Remove-Item Env:COOKIE_SECURE -ErrorAction SilentlyContinue } else { $env:COOKIE_SECURE = $prevCookieSecure }
    if ($null -eq $prevDbUrl) { Remove-Item Env:BREWFLOW_DB_URL -ErrorAction SilentlyContinue } else { $env:BREWFLOW_DB_URL = $prevDbUrl }
}
