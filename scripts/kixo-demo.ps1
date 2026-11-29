# Kixo public demo (https://demo.kixo.trade, and kixo.trade/demo redirects there): keeps two
# things running on this PC and restarts them when they stop:
#   1. the demo website: a second build of apps/web (.next-demo, built with
#      NEXT_PUBLIC_GATEWAY_URL=https://demo.kixo.trade/gw) on port 3002, without the admin;
#   2. an SSH tunnel to the VPS that carries the site (port 3002) and the gateway (8080) to
#      the VPS's 127.0.0.1:3102 and :3108, where nginx and the Cloudflare Tunnel serve them.
# The gateway itself is the one Kixo already runs (one gateway, so nothing runs twice).
# Started by kixo-start.cmd; stopped by kixo-stop.cmd. Log: E:\KixoData\logs\demo.log
#
# Build the demo website after changes to apps/web:
#   cd apps\web
#   $env:NEXT_DIST_DIR=".next-demo"; $env:NEXT_PUBLIC_GATEWAY_URL="https://demo.kixo.trade/gw"
#   $env:NEXT_PUBLIC_SITE_URL="https://demo.kixo.trade"; $env:NEXT_PUBLIC_NOINDEX="1"; pnpm build

$Root = "E:\Moxnexa Trade"
$Logs = "E:\KixoData\logs"
$Log = Join-Path $Logs "demo.log"
$Server = "administrator@209.209.40.179"
$Port = 10059
New-Item -ItemType Directory -Force -Path $Logs | Out-Null
function Write-Log($t) { Add-Content -Path $Log -Encoding utf8 -Value ("{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $t) }

function SiteUp { try { (Invoke-WebRequest http://127.0.0.1:3002 -UseBasicParsing -TimeoutSec 5) | Out-Null; $true } catch { $false } }
function TunnelUp { [bool](Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | Where-Object { $_.CommandLine -match '3102:127.0.0.1:3002' }) }

Write-Log "demo keeper started"
while ($true) {
  if (-not (Test-Path "$Root\apps\web\.next-demo")) {
    Write-Log "no demo build (.next-demo): build it first"
    Start-Sleep -Seconds 300
    continue
  }
  if (-not (SiteUp)) {
    Write-Log "starting the demo website on :3002"
    # A random admin address nobody knows: the admin page does not exist on the demo.
    $hidden = ([guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N"))
    $cmd = "set NEXT_DIST_DIR=.next-demo&& set ADMIN_PATH=$hidden&& pnpm exec next start -p 3002 >> `"$Logs\demo-web.log`" 2>&1"
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", $cmd -WorkingDirectory "$Root\apps\web" -WindowStyle Hidden
    Start-Sleep -Seconds 20
  }
  if (-not (TunnelUp)) {
    Write-Log "opening the tunnel to the VPS"
    $sshArgs = @("-N", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3", "-o", "ExitOnForwardFailure=yes",
              "-R", "127.0.0.1:3102:127.0.0.1:3002", "-R", "127.0.0.1:3108:127.0.0.1:8080", "-p", "$Port", $Server)
    Start-Process -FilePath "ssh.exe" -ArgumentList $sshArgs -WindowStyle Hidden
    Start-Sleep -Seconds 10
  }
  Start-Sleep -Seconds 30
}
