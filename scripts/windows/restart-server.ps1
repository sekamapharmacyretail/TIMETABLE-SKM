param(
  [string]$TaskName = 'TIMETABLE-SKM-Server',
  [int]$Port = 3000
)

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host '=== Restarting TIMETABLE-SKM Server ===' -ForegroundColor Cyan
& (Join-Path $ScriptDir 'stop-server.ps1') -TaskName $TaskName -Port $Port
Start-Sleep -Seconds 2
& (Join-Path $ScriptDir 'start-server.ps1') -TaskName $TaskName -Port $Port
exit $LASTEXITCODE
