param(
  [int]$Port = 3000
)

$ErrorActionPreference = 'Continue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$LogsDir = Join-Path $AppRoot 'logs'
$StopFlag = Join-Path $LogsDir 'stop.flag'
$PidFile = Join-Path $LogsDir 'server.pid'
$WatchdogLog = Join-Path $LogsDir 'watchdog.log'
$OutLog = Join-Path $LogsDir 'server-out.log'
$ErrLog = Join-Path $LogsDir 'server-err.log'
$DistIndex = Join-Path $AppRoot 'dist\index.html'
$TsxCli = Join-Path $AppRoot 'node_modules\tsx\dist\cli.mjs'
$ServerTs = Join-Path $AppRoot 'server.ts'
$DbPath = Join-Path $AppRoot 'data\timetable.sqlite'

New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $DbPath) | Out-Null

function Rotate-LogIfNeeded {
  param([string]$FilePath, [long]$MaxBytes = 5242880, [int]$Keep = 5)
  try {
    if (-not (Test-Path $FilePath)) { return }
    $info = Get-Item $FilePath
    if ($info.Length -lt $MaxBytes) { return }
    for ($i = $Keep; $i -ge 1; $i--) {
      $src = if ($i -eq 1) { $FilePath } else { "$FilePath.$($i - 1)" }
      $dst = "$FilePath.$i"
      if (Test-Path $src) {
        Move-Item -Force -Path $src -Destination $dst
      }
    }
  } catch {
    # Ignore rotation errors
  }
}

function Write-WatchdogLog {
  param([string]$Message)
  Rotate-LogIfNeeded -FilePath $WatchdogLog
  $stamp = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss.fffK')
  Add-Content -Path $WatchdogLog -Value "[$stamp] $Message" -Encoding UTF8
}

function Test-ServerHealthy {
  try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2 -ErrorAction Stop
    return ($resp.ok -eq $true -and $resp.mode -eq 'local-sqlite')
  } catch {
    return $false
  }
}

# System-wide named Mutex prevents duplicate watchdog runners even if triggered twice
$mutexName = 'Global\TIMETABLE_SKM_SERVER_MUTEX'
$createdNew = $false
try {
  $mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$createdNew)
} catch {
  # Fallback for non-elevated session testing
  $mutex = New-Object System.Threading.Mutex($true, 'Local\TIMETABLE_SKM_SERVER_MUTEX', [ref]$createdNew)
}

if (-not $createdNew) {
  Write-WatchdogLog 'Another runner instance already holds the mutex. Exiting without starting a duplicate.'
  exit 0
}

try {
  Set-Location $AppRoot
  $env:PORT = [string]$Port
  $env:NODE_ENV = 'production'
  if (-not $env:SQLITE_DB_PATH) {
    $env:SQLITE_DB_PATH = $DbPath
  }

  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Write-WatchdogLog 'ERROR: node.exe not found in PATH. Install Node.js 22.5+ and restart the server task.'
    exit 1
  }
  $NodeExe = $nodeCmd.Source

  if (-not (Test-Path $TsxCli)) {
    Write-WatchdogLog "ERROR: Missing $TsxCli. Run npm install in $AppRoot first."
    exit 1
  }

  if (-not (Test-Path $DistIndex)) {
    Write-WatchdogLog "WARNING: Missing $DistIndex. Run npm run build in $AppRoot for production mode."
  }

  Write-WatchdogLog "Watchdog started. AppRoot=$AppRoot Port=$Port Node=$NodeExe DB=$($env:SQLITE_DB_PATH)"
  $backoffSeconds = 5

  while (-not (Test-Path $StopFlag)) {
    # Never spawn a second server if port 3000 is already serving TIMETABLE-SKM
    if (Test-ServerHealthy) {
      Write-WatchdogLog "Port $Port is already healthy and serving TIMETABLE-SKM. Monitoring existing instance..."
      Start-Sleep -Seconds 15
      continue
    }

    Rotate-LogIfNeeded -FilePath $OutLog
    Rotate-LogIfNeeded -FilePath $ErrLog

    $startedAt = Get-Date
    Write-WatchdogLog "Launching Node server: `"$NodeExe`" `"$TsxCli`" `"$ServerTs`""

    try {
      $proc = Start-Process -FilePath $NodeExe `
        -ArgumentList @("`"$TsxCli`"", "`"$ServerTs`"") `
        -WorkingDirectory $AppRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $OutLog `
        -RedirectStandardError $ErrLog `
        -PassThru

      Set-Content -Path $PidFile -Value $proc.Id -Encoding ASCII
      Write-WatchdogLog "Node server launched with PID $($proc.Id)."

      $proc.WaitForExit()
      $exitCode = $proc.ExitCode
      $ranSeconds = [int]((Get-Date) - $startedAt).TotalSeconds

      if (Test-Path $StopFlag) {
        Write-WatchdogLog "Stop flag detected after PID $($proc.Id) exited (code=$exitCode). Exiting watchdog cleanly."
        break
      }

      if ($ranSeconds -ge 60) {
        $backoffSeconds = 5
      }

      Write-WatchdogLog "Node server PID $($proc.Id) exited unexpectedly (code=$exitCode, ran=${ranSeconds}s). Restarting in ${backoffSeconds}s..."
      Start-Sleep -Seconds $backoffSeconds
      $backoffSeconds = [Math]::Min(30, $backoffSeconds * 2)
    } catch {
      Write-WatchdogLog "ERROR launching/waiting for Node server: $($_.Exception.Message). Retrying in ${backoffSeconds}s..."
      Start-Sleep -Seconds $backoffSeconds
      $backoffSeconds = [Math]::Min(30, $backoffSeconds * 2)
    }
  }

  Write-WatchdogLog 'Watchdog stopped cleanly.'
} finally {
  if ($mutex) {
    try { $mutex.ReleaseMutex() } catch {}
    $mutex.Dispose()
  }
}
