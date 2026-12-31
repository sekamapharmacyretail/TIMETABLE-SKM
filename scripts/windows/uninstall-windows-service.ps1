param(
  [string]$TaskName = 'TIMETABLE-SKM-Server',
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'ERROR: Please run uninstall-server.bat as Administrator.' -ForegroundColor Red
  exit 1
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
& (Join-Path $ScriptDir 'stop-server.ps1') -TaskName $TaskName -Port $Port

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed Scheduled Task: $TaskName" -ForegroundColor Green
} else {
  Write-Host "Scheduled Task not found: $TaskName"
}

Write-Host 'NOTE: Your SQLite database (data\timetable.sqlite), backups, and logs were NOT deleted.' -ForegroundColor Cyan
