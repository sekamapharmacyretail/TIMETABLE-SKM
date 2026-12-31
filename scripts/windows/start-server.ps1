param(
  [string]$TaskName = 'TIMETABLE-SKM-Server',
  [int]$Port = 3000
)

$ErrorActionPreference = 'Continue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$LogsDir = Join-Path $AppRoot 'logs'
$StopFlag = Join-Path $LogsDir 'stop.flag'

New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null

function Test-ServerHealthy {
  try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2 -ErrorAction Stop
    return ($resp.ok -eq $true -and $resp.mode -eq 'local-sqlite')
  } catch {
    return $false
  }
}

if (Test-ServerHealthy) {
  Write-Host "TIMETABLE-SKM server is ALREADY running on port $Port. No duplicate instance started." -ForegroundColor Green
  & (Join-Path $ScriptDir 'status-server.ps1') -TaskName $TaskName -Port $Port
  exit 0
}

if (Test-Path $StopFlag) {
  Remove-Item -Force $StopFlag
}

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) {
  Write-Host "ERROR: Scheduled Task '$TaskName' is not installed yet." -ForegroundColor Red
  Write-Host 'Run scripts\windows\install-server.bat as Administrator first.'
  exit 1
}

Write-Host "Starting scheduled task '$TaskName'..."
Start-ScheduledTask -TaskName $TaskName

$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  if (Test-ServerHealthy) {
    $ready = $true
    break
  }
}

if ($ready) {
  Write-Host 'TIMETABLE-SKM server started successfully in the background.' -ForegroundColor Green
  & (Join-Path $ScriptDir 'status-server.ps1') -TaskName $TaskName -Port $Port
  exit 0
} else {
  Write-Host 'WARNING: Server did not respond to /api/health within 30 seconds. Check logs\watchdog.log and logs\server-err.log.' -ForegroundColor Yellow
  & (Join-Path $ScriptDir 'status-server.ps1') -TaskName $TaskName -Port $Port
  exit 1
}
