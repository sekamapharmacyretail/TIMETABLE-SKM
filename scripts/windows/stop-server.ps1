param(
  [string]$TaskName = 'TIMETABLE-SKM-Server',
  [int]$Port = 3000
)

$ErrorActionPreference = 'Continue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$LogsDir = Join-Path $AppRoot 'logs'
$StopFlag = Join-Path $LogsDir 'stop.flag'
$PidFile = Join-Path $LogsDir 'server.pid'

New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
Set-Content -Path $StopFlag -Value ((Get-Date).ToString('o')) -Encoding UTF8

Write-Host "Stopping TIMETABLE-SKM server..."

# Stop Scheduled Task first so watchdog does not restart Node
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  try {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  } catch {
    # continue to PID cleanup
  }
}

# Stop only the exact TIMETABLE-SKM Node process recorded in logs\server.pid
if (Test-Path $PidFile) {
  $rawPid = (Get-Content -Path $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  $targetPid = 0
  if ([int]::TryParse("$rawPid".Trim(), [ref]$targetPid) -and $targetPid -gt 0) {
    $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'node') {
      Write-Host "Stopping Node process PID $targetPid..."
      Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
    }
  }
}

# Fallback: stop any lingering server-runner.ps1 watchdog specifically matching this app folder
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*server-runner.ps1*' -and $_.CommandLine -like "*$AppRoot*" } |
  ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }

# Wait briefly for port 3000 to close
for ($i = 0; $i -lt 15; $i++) {
  try {
    Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
    Start-Sleep -Seconds 1
  } catch {
    break
  }
}

if (Test-Path $PidFile) {
  Remove-Item -Force $PidFile -ErrorAction SilentlyContinue
}

Write-Host 'SERVER STATUS: Stopped' -ForegroundColor Yellow
