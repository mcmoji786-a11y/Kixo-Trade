# Opens the server's admin (demo.kixo.trade) in the browser and puts the admin key on the
# clipboard, so it can be pasted into the admin's key box. Nothing secret is stored here:
# the secret address is read from the server (/etc/kixo/web.env) and the key from .env.
# The admin opens only from the owner's own internet address (ADMIN_ALLOWED_IPS).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$path = (ssh -p 10059 -o ConnectTimeout=10 administrator@209.209.40.179 "sudo -n grep '^ADMIN_PATH=' /etc/kixo/web.env | cut -d= -f2-").Trim().Trim('/')
if ($path.Length -lt 16) { Write-Host "The server has no admin address set."; exit 1 }
$key = ((Get-Content (Join-Path $root ".env") | Where-Object { $_ -like 'ADMIN_TOKEN=*' } | Select-Object -First 1) -replace '^ADMIN_TOKEN=', '').Trim()
Set-Clipboard -Value $key
Start-Process "https://demo.kixo.trade/$path"
Write-Host "Kixo admin opened in your browser. The admin key is on your clipboard: paste it with Ctrl+V."
