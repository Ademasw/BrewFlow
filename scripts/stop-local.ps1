<#
.SYNOPSIS
  Stop local BrewFlow frontend, backend, and PostgreSQL processes started by scripts\start-local.ps1.
#>
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PidsFile = Join-Path $Root ".local\pids.json"
if (Test-Path $PidsFile) {
  $pids = Get-Content $PidsFile | ConvertFrom-Json
  foreach ($p in @($pids.webPid, $pids.backendPid)) {
    if ($p) { & taskkill /PID $p /T /F 2>$null | Out-Null }
  }
  Remove-Item -Force $PidsFile -ErrorAction SilentlyContinue
}

$PgBin = @("C:\Program Files\PostgreSQL\18\bin", "C:\Program Files\PostgreSQL\17\bin") |
  Where-Object { Test-Path (Join-Path $_ "pg_ctl.exe") } | Select-Object -First 1
if ($PgBin -and (Test-Path (Join-Path $Root ".local\pgdata\PG_VERSION"))) {
  & (Join-Path $PgBin "pg_ctl.exe") -D (Join-Path $Root ".local\pgdata") -w stop 2>$null | Out-Null
}
Write-Host "BrewFlow local services stopped."
