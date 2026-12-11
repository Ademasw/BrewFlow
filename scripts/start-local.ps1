<#
.SYNOPSIS
  One-command local launcher for BrewFlow on Windows (PostgreSQL, Spring Boot backend, Next.js frontend).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1
  powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1 -RetrainML
#>
param(
  [switch]$Rebuild,
  [switch]$RetrainML
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root

# Locate PostgreSQL (18 preferred, 17 fallback)
$PgBin = @("C:\Program Files\PostgreSQL\18\bin", "C:\Program Files\PostgreSQL\17\bin") |
  Where-Object { Test-Path (Join-Path $_ "postgres.exe") } | Select-Object -First 1
if (-not $PgBin) { throw "PostgreSQL bin directory not found under C:\Program Files\PostgreSQL\18 or 17." }

# Locate Java >= 21 (JDK 27/21)
$JavaBin = @("C:\Program Files\Java\jdk-21\bin", "C:\Program Files\Java\jdk-27\bin") |
  Where-Object { Test-Path (Join-Path $_ "java.exe") } | Select-Object -First 1
if (-not $JavaBin) { $JavaBin = (Split-Path (Get-Command java).Source) }
$JavaExe = Join-Path $JavaBin "java.exe"
$JavaHomeDir = Split-Path $JavaBin -Parent

Write-Host "1/4 Starting local PostgreSQL on 127.0.0.1:55432..." -ForegroundColor Cyan
$PgData = Join-Path $Root ".local\pgdata"
New-Item -ItemType Directory -Force -Path (Join-Path $Root ".local") | Out-Null
if (-not (Test-Path (Join-Path $PgData "PG_VERSION"))) {
  & (Join-Path $PgBin "initdb.exe") -D $PgData -U postgres -A trust -E UTF8 --locale=C | Out-Null
}
& (Join-Path $PgBin "pg_ctl.exe") -D $PgData -o "-p 55432 -c listen_addresses=127.0.0.1" -l (Join-Path $Root ".local\pg.log") -w start | Out-Null
foreach ($db in @("brewflow", "brewflow_test")) {
  $exists = & (Join-Path $PgBin "psql.exe") -h 127.0.0.1 -p 55432 -U postgres -tAc "select 1 from pg_database where datname='$db'"
  if ($exists -ne "1") {
    & (Join-Path $PgBin "createdb.exe") -h 127.0.0.1 -p 55432 -U postgres $db
  }
}

$Jar = Join-Path $Root "backend\target\brewflow-backend-0.3.2-SNAPSHOT.jar"
if ($Rebuild -or -not (Test-Path $Jar)) {
  Write-Host "Building Spring Boot backend JAR..." -ForegroundColor Cyan
  Push-Location (Join-Path $Root "backend")
  $env:JAVA_HOME = $JavaHomeDir
  & .\mvnw.cmd package -DskipTests -q
  Pop-Location
}

if ($Rebuild -or -not (Test-Path (Join-Path $Root "web\.next\BUILD_ID"))) {
  Write-Host "Building Next.js frontend..." -ForegroundColor Cyan
  Push-Location (Join-Path $Root "web")
  if (-not (Test-Path "node_modules")) { & npm.cmd ci --silent }
  & npm.cmd run build
  Pop-Location
}

# Create scripts/demo.env from example if missing
$DemoEnv = Join-Path $Root "scripts\demo.env"
if (-not (Test-Path $DemoEnv)) {
  @"
BREWFLOW_URL=http://127.0.0.1:8080
DEMO_ADMIN_LOGIN=owner
DEMO_ADMIN_BOOTSTRAP_PASSWORD=brewflow-init-pass-2026
DEMO_ADMIN_PASSWORD=brewflow-owner-2026
DEMO_CASHIER_LOGIN=aida
DEMO_CASHIER_TEMP_PIN=112233
DEMO_CASHIER_PIN=445566
DEMO_BARISTA_LOGIN=timur
DEMO_BARISTA_TEMP_PIN=223344
DEMO_BARISTA_PIN=556677
"@ | Set-Content -Encoding UTF8 $DemoEnv
}

# Bootstrap first admin if database has no admin yet
$HasAdmin = & (Join-Path $PgBin "psql.exe") -h 127.0.0.1 -p 55432 -U postgres -d brewflow -tAc "select count(*) from staff_user where role = 'ADMIN'" 2>$null
if (-not $HasAdmin -or $HasAdmin -eq "0") {
  Write-Host "Bootstrapping initial admin account..." -ForegroundColor Cyan
  $EnvMap = @{}
  Get-Content $DemoEnv | Where-Object { $_ -and -not $_.StartsWith("#") } | ForEach-Object {
    $idx = $_.IndexOf("="); if ($idx -gt 0) { $EnvMap[$_.Substring(0, $idx)] = $_.Substring($idx + 1) }
  }
  $PwFile = Join-Path $env:TEMP "bf-boot-$PID.txt"
  [System.IO.File]::WriteAllText($PwFile, $EnvMap["DEMO_ADMIN_BOOTSTRAP_PASSWORD"])
  icacls $PwFile /inheritance:r /grant:r "$($env:USERNAME):R" | Out-Null
  $env:APP_MODE = "TRAINING"
  $env:BOOTSTRAP_ADMIN_LOGIN = $EnvMap["DEMO_ADMIN_LOGIN"]
  $env:BOOTSTRAP_ADMIN_PASSWORD_FILE = $PwFile
  & $JavaExe -jar $Jar bootstrap-admin
  icacls $PwFile /grant:r "$($env:USERNAME):F" | Out-Null
  Remove-Item -Force $PwFile -ErrorAction SilentlyContinue
}

Write-Host "2/4 Starting Spring Boot backend on http://127.0.0.1:8080..." -ForegroundColor Cyan
$BackendCmd = "set APP_MODE=TRAINING&& set COOKIE_SECURE=false&& `"$JavaExe`" -jar `"$Jar`""
$BackendProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", $BackendCmd -WorkingDirectory $Root `
  -RedirectStandardOutput (Join-Path $Root ".local\backend.log") `
  -RedirectStandardError (Join-Path $Root ".local\backend.err.log") -PassThru -WindowStyle Hidden

$Deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $Deadline) {
  try {
    $r = Invoke-RestMethod "http://127.0.0.1:8080/actuator/health/readiness" -TimeoutSec 2
    if ($r.status -eq "UP") { break }
  } catch {}
  Start-Sleep -Milliseconds 500
}

Write-Host "3/4 Ensuring demo menu, staff, and open shift..." -ForegroundColor Cyan
& node (Join-Path $Root "scripts\demo-seed.mjs")

$HasMl = & (Join-Path $PgBin "psql.exe") -h 127.0.0.1 -p 55432 -U postgres -d brewflow -tAc "select count(*) from ml_upsell_rule" 2>$null
if ($RetrainML -or -not $HasMl -or $HasMl -eq "0") {
  Write-Host "Running PySpark ML pipeline (Parquet DWH -> PostgreSQL)..." -ForegroundColor Cyan
  $VenvPy = Join-Path $Root "analytics\.venv\Scripts\python.exe"
  $PyExe = if (Test-Path $VenvPy) { $VenvPy } else { "python" }
  & $PyExe (Join-Path $Root "analytics\run_pipeline.py")
}

Write-Host "4/4 Starting Next.js frontend on http://localhost:3000..." -ForegroundColor Cyan
$WebProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm.cmd run start" -WorkingDirectory (Join-Path $Root "web") `
  -RedirectStandardOutput (Join-Path $Root ".local\web.log") `
  -RedirectStandardError (Join-Path $Root ".local\web.err.log") -PassThru -WindowStyle Hidden

@{ backendPid = $BackendProc.Id; webPid = $WebProc.Id } | ConvertTo-Json | Set-Content (Join-Path $Root ".local\pids.json")

Write-Host ""
Write-Host "BrewFlow is running!" -ForegroundColor Green
Write-Host "  Web UI:   http://localhost:3000"
Write-Host "  Swagger:  http://localhost:8080/swagger-ui.html"
Write-Host "  Logins:   scripts\demo.env"
Write-Host "  Stop all: powershell -ExecutionPolicy Bypass -File scripts\stop-local.ps1"
