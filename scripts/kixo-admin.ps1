# Opens the server's admin (demo.kixo.trade) in the browser and puts the admin key on the
# clipboard, so it can be pasted into the admin's key box. Nothing secret is stored here:
# the secret address is read from the server (/etc/kixo/web.env) and the key from .env.
# The admin opens only from the owner's own internet address. When this PC's address has
# changed (home internet does that), it is added to the admin's list first, from inside
# the server over SSH (the gateway accepts admin calls from the server itself), so the
# admin never goes "not found" and nothing restarts.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$ssh = @("-p", "10059", "-o", "ConnectTimeout=15", "administrator@209.209.40.179")

$ip = (Invoke-RestMethod -Uri "https://api.ipify.org" -TimeoutSec 15).ToString().Trim()
if ($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { Write-Host "Could not read this PC's internet address."; exit 1 }
# Ask the gateway, from the server itself, for the list; add this address if it is missing.
$remote = @'
T=$(sudo -n grep '^ADMIN_TOKEN=' /etc/kixo/gateway.env | cut -d= -f2-)
IP=__IP__
if curl -s -H "x-admin-token: $T" -H "x-forwarded-for: $IP" http://127.0.0.1:8080/admin/ips | grep -q '"listed":true'; then echo "already allowed"; else curl -s -o /dev/null -w "%{http_code} added" -H "x-admin-token: $T" -H "content-type: application/json" -d "{\"ip\":\"$IP\",\"label\":\"Founder PC (auto)\"}" http://127.0.0.1:8080/admin/ips; fi
'@
# Sent as base64: Windows PowerShell mangles quotes in arguments and piped text.
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($remote.Replace("__IP__", $ip) -replace "`r", "")))
$result = & ssh @ssh "echo $b64 | base64 -d | bash"
Write-Host "This PC ($ip): $result"

$path = (& ssh @ssh "sudo -n grep '^ADMIN_PATH=' /etc/kixo/web.env | cut -d= -f2-").Trim().Trim('/')
if ($path.Length -lt 16) { Write-Host "The server has no admin address set."; exit 1 }
$key = ((Get-Content (Join-Path $root ".env") | Where-Object { $_ -like 'ADMIN_TOKEN=*' } | Select-Object -First 1) -replace '^ADMIN_TOKEN=', '').Trim()
Set-Clipboard -Value $key
Start-Process "https://demo.kixo.trade/$path"
Write-Host "Kixo admin opened in your browser. The admin key is on your clipboard: paste it with Ctrl+V."
