param(
  [string]$TaskName = 'TIMETABLE-SKM-Server',
  [int]$Port = 3000
)

$ErrorActionPreference = 'Continue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$DbPath = Join-Path $AppRoot 'data\timetable.sqlite'
$LogsDir = Join-Path $AppRoot 'logs'
$WatchdogLog = Join-Path $LogsDir 'watchdog.log'

Write-Host '============================================' -ForegroundColor Cyan
Write-Host '  TIMETABLE-SKM Windows Server Status' -ForegroundColor Cyan
Write-Host '============================================' -ForegroundColor Cyan

# Check Scheduled Task registration/state
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  Write-Host ("Task Scheduler : Installed ({0}) - State: {1}" -f $TaskName, $task.State)
} else {
  Write-Host ("Task Scheduler : Not installed ({0})" -f $TaskName) -ForegroundColor Yellow
}

# Check live HTTP health endpoint
$isRunning = $false
$healthData = $null
try {
  $healthData = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2 -ErrorAction Stop
  if ($healthData.ok -eq $true -and $healthData.mode -eq 'local-sqlite') {
    $isRunning = $true
  }
} catch {
  $isRunning = $false
}

if ($isRunning) {
  Write-Host 'SERVER STATUS  : Running' -ForegroundColor Green
  Write-Host ("Node PID       : {0}" -f $healthData.pid)
  Write-Host ("Uptime         : {0} seconds" -f $healthData.uptimeSeconds)
  Write-Host ("Local URL      : http://localhost:{0}" -f $Port)

  $lanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.IPAddress -notlike '127.*' -and
      $_.IPAddress -notlike '169.254.*' -and
      $_.PrefixOrigin -ne 'WellKnown'
    } | Select-Object -ExpandProperty IPAddress -Unique
  foreach ($ip in $lanIps) {
    Write-Host ("Wi-Fi Share URL: http://{0}:{1}" -f $ip, $Port) -ForegroundColor Green
  }
} else {
  Write-Host 'SERVER STATUS  : Stopped' -ForegroundColor Red
  Write-Host ("Port {0} is not responding to /api/health." -f $Port)
}

# Check SQLite database file (read-only)
if (Test-Path $DbPath) {
  $dbItem = Get-Item $DbPath
  Write-Host ("SQLite DB      : OK ({0:N0} bytes) at {1}" -f $dbItem.Length, $DbPath)
} else {
  Write-Host ("SQLite DB      : Not created yet ({0})" -f $DbPath) -ForegroundColor Yellow
}

Write-Host ("Logs Folder    : {0}" -f $LogsDir)
if (Test-Path $WatchdogLog) {
  Write-Host '--- Recent watchdog.log lines ---' -ForegroundColor DarkGray
  Get-Content -Path $WatchdogLog -Tail 5 | ForEach-Object { Write-Host "  $_" }
}
Write-Host '============================================' -ForegroundColor Cyan

if ($isRunning) { exit 0 } else { exit 1 }
