# Kixo AI big test, run after the night's training: waits until kixo-ai-nightly has
# finished, pauses Kixo on this PC (the tests need the memory), then runs
#   1. ai/train_market_first.py   rise-or-drop-first for established coins
#   2. ai/big_test.py              every coin, 2-minute read (walk-forward)
#   3. ai/big_test.py (30 s)       every coin, the early read
# and starts Kixo again. Results: E:\Kixo AI Results\<date>\big-test.html.
# Log: E:\KixoData\logs\ai-bigtest.log
# -BigOnly: only the two big tests (when the range read and market model already ran).
param([switch]$BigOnly)
$Root = "E:\Moxnexa Trade"
$Py = "E:\KixoAI\venv\Scripts\python.exe"
$Logs = "E:\KixoData\logs"
$Log = Join-Path $Logs "ai-bigtest.log"
function Write-Log($text) { Add-Content -Path $Log -Encoding utf8 -Value ("{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $text) }

Write-Log "waiting for the night's training to finish"
while (Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'kixo-ai-nightly\.ps1' }) { Start-Sleep -Seconds 60 }
Start-Sleep -Seconds 120

Write-Log "pausing Kixo for the tests"
New-Item -ItemType File -Force -Path "E:\KixoData\watchdog.pause" | Out-Null
Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`"$Root\scripts\kixo-stop.cmd`"" -WindowStyle Hidden -Wait
Start-Sleep -Seconds 5
try {
    # The range read first (higher or lower, by how much): new coins with 12 imported days
    # next to all of Kixo's own, and established coins.
    if (-not $BigOnly) {
    $env:KIXO_SCALP_EXTRA_DAYS = "12"
    & $Py "$Root\ai\train_range.py" *> "$Logs\ai-range.log"
    Write-Log ("range read: exit $LASTEXITCODE; " + ((Get-Content "$Logs\ai-range.log" | Select-String -Pattern "tested .* coins;" | ForEach-Object { $_.Line.Trim() }) -join " | "))

    & $Py "$Root\ai\train_market_first.py" *> "$Logs\ai-market-first.log"
    Write-Log ("market first-move: exit $LASTEXITCODE; " + ((Get-Content "$Logs\ai-market-first.log" | Select-String -Pattern "^\d+[mh] " | ForEach-Object { $_.Line.Trim() }) -join " | "))
    }

    Remove-Item Env:KIXO_WINDOW -ErrorAction SilentlyContinue
    $env:KIXO_EXTRA_DAYS = "0"
    & $Py "$Root\ai\big_test.py" *> "$Logs\ai-bigtest-120.log"
    Write-Log ("big test 2 min: exit $LASTEXITCODE; " + ((Get-Content "$Logs\ai-bigtest-120.log" | Select-String -Pattern "^TESTED" | ForEach-Object { $_.Line.Trim() }) -join " "))

    $env:KIXO_WINDOW = "30"
    & $Py "$Root\ai\big_test.py" *> "$Logs\ai-bigtest-30.log"
    Write-Log ("big test 30 s: exit $LASTEXITCODE; " + ((Get-Content "$Logs\ai-bigtest-30.log" | Select-String -Pattern "^TESTED" | ForEach-Object { $_.Line.Trim() }) -join " "))
    Remove-Item Env:KIXO_WINDOW -ErrorAction SilentlyContinue
} finally {
    Remove-Item -Force -Path "E:\KixoData\watchdog.pause" -ErrorAction SilentlyContinue
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`"$Root\scripts\kixo-start.cmd`"" -WindowStyle Hidden
    Write-Log "Kixo started again; done"
}
