param(
  [string]$TaskName = 'TIMETABLE-SKM-Server',
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'

# Ensure Administrator privileges
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'ERROR: Please run install-server.bat / install-windows-service.ps1 as Administrator.' -ForegroundColor Red
  exit 1
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$RunnerScript = Join-Path $ScriptDir 'server-runner.ps1'
$LogsDir = Join-Path $AppRoot 'logs'
$DataDir = Join-Path $AppRoot 'data'
$DbPath = Join-Path $DataDir 'timetable.sqlite'
$DistIndex = Join-Path $AppRoot 'dist\index.html'
$StopFlag = Join-Path $LogsDir 'stop.flag'

Write-Host '=== Installing TIMETABLE-SKM Background Windows Server ===' -ForegroundColor Cyan
Write-Host "App folder : $AppRoot"
Write-Host "SQLite DB  : $DbPath (existing database will be preserved untouched)"

# Check Node.js version (22.5+ required for built-in node:sqlite)
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host 'ERROR: Node.js is not installed or not in system PATH. Install Node.js 22 LTS first.' -ForegroundColor Red
  exit 1
}
$nodeVerText = (& node -v).Trim()
Write-Host "Node.js    : $nodeVerText ($($nodeCmd.Source))"
$verMatch = [regex]::Match($nodeVerText, '^v(\d+)\.(\d+)\.')
if ($verMatch.Success) {
  $major = [int]$verMatch.Groups[1].Value
  $minor = [int]$verMatch.Groups[2].Value
  if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 5)) {
    Write-Host "ERROR: Node.js 22.5 or newer is required (found $nodeVerText)." -ForegroundColor Red
    exit 1
  }
}

# Create required folders without modifying existing database
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null

# Confirm node_modules exist
if (-not (Test-Path (Join-Path $AppRoot 'node_modules\tsx\dist\cli.mjs'))) {
  Write-Host 'Installing npm dependencies...' -ForegroundColor Yellow
  Push-Location $AppRoot
  try {
    & npm install
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
  } finally {
    Pop-Location
  }
}

# Build dist only if missing (does not touch data/timetable.sqlite)
if (-not (Test-Path $DistIndex)) {
  Write-Host 'Building frontend production bundle (npm run build)...' -ForegroundColor Yellow
  Push-Location $AppRoot
  try {
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed.' }
  } finally {
    Pop-Location
  }
}

# Ensure Private-network-only firewall rule for port 3000
$ruleName = 'Sekama Timetable LAN (Port 3000)'
$existingRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if (-not $existingRule) {
  Write-Host "Creating Windows Firewall rule (Private network only) for TCP port $Port..." -ForegroundColor Yellow
  New-NetFirewallRule -DisplayName $ruleName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort $Port `
    -Profile Private `
    -Action Allow | Out-Null
} else {
  Write-Host "Firewall rule already exists: $ruleName"
}

# Register Task Scheduler job running as SYSTEM at boot (even before any user signs in)
$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$taskArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$RunnerScript`" -Port $Port"

$action = New-ScheduledTaskAction -Execute $psExe -Argument $taskArgs -WorkingDirectory $AppRoot
$trigger = New-ScheduledTaskTrigger -AtStartup
$trigger.Delay = 'PT10S'
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1)

if (Test-Path $StopFlag) {
  Remove-Item -Force $StopFlag
}

Register-ScheduledTask -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description 'Sekama Pharmacy TIMETABLE-SKM local Express + SQLite background server (starts at Windows boot before login, auto-restarts on crash).' `
  -Force | Out-Null

Write-Host "Scheduled Task registered: $TaskName (AtStartup, SYSTEM, hidden background, auto-restart)." -ForegroundColor Green

# Start immediately unless already running
& (Join-Path $ScriptDir 'start-server.ps1') -TaskName $TaskName -Port $Port
