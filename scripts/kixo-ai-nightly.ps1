# Kixo AI, every night: retrain on all data collected so far, then run the Strategy Lab
# so the site's "latest check" of the Auto trade rule is fresh. Installed as a Windows
# scheduled task by kixo-ai-nightly-install.cmd (04:00 every day).
#
# Training needs about 4 GB of free memory. If there is less, it waits up to an hour for
# it, then skips the night (the old models stay in use) and says so in the log.
# Log: E:\KixoData\logs\ai-nightly.log

$Root = "E:\Moxnexa Trade"
$Py = "E:\KixoAI\venv\Scripts\python.exe"
$Logs = "E:\KixoData\logs"
$Log = Join-Path $Logs "ai-nightly.log"
New-Item -ItemType Directory -Force -Path $Logs | Out-Null

function Write-Log($text) {
    Add-Content -Path $Log -Encoding utf8 -Value ("{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $text)
}

if (-not (Test-Path $Py)) { Write-Log "Kixo AI is not set up on this PC"; exit 1 }

function FreeGB { (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB }

$waited = 0
while ((FreeGB) -lt 4 -and $waited -lt 60) {
    Start-Sleep -Seconds 60
    $waited++
}
if ((FreeGB) -lt 4) {
    Write-Log ("skipped: only {0:N1} GB of memory free" -f (FreeGB))
    # Not a success: the daily trainer tries again later.
    exit 2
}

# Imported days to train with (0 = all of them). All data first; if that runs out of
# memory (a 16 GB PC), the newest 10 days, so the night still gives a fresh model.
$env:KIXO_EXTRA_DAYS = "0"
Write-Log "training started (all imported data)"
& $Py "$Root\ai\train_rug.py" *> "$Logs\ai-train.log"
if ($LASTEXITCODE -ne 0) {
    Write-Log "training on all data failed (memory?): trying the newest 10 imported days"
    $env:KIXO_EXTRA_DAYS = "10"
    & $Py "$Root\ai\train_rug.py" *> "$Logs\ai-train.log"
}
if ($LASTEXITCODE -ne 0) { Write-Log "training failed (old models stay): see ai-train.log"; exit 1 }
$summary = (Get-Content "$Logs\ai-train.log" | Select-String -Pattern "coins with a full first hour|DUMP:|PUMP:" | ForEach-Object { $_.Line.Trim() }) -join " | "
Write-Log "trained: $summary"

# The early read (first 30 seconds), saved as early30_*: the newest 10 imported days keep
# it to about an hour. A failure keeps the early model in use and does not stop the night.
$env:KIXO_WINDOW = "30"
$env:KIXO_EXTRA_DAYS = "10"
& $Py "$Root\ai\train_rug.py" *> "$Logs\ai-train-early30.log"
if ($LASTEXITCODE -eq 0) {
    $early = (Get-Content "$Logs\ai-train-early30.log" | Select-String -Pattern "DUMP:|PUMP:" | ForEach-Object { $_.Line.Trim() }) -join " | "
    Write-Log "early read (30s) trained: $early"
} else {
    Write-Log "early read (30s) training failed (the one in use stays): see ai-train-early30.log"
}
Remove-Item Env:KIXO_WINDOW -ErrorAction SilentlyContinue

# The range read (higher or lower, by how much) and established coins' rise-or-drop-first:
# retrained and re-tested every night; each window reaches the app only if it passes its
# test (the scripts decide). Failures keep the models in use and do not stop the night.
$env:KIXO_SCALP_EXTRA_DAYS = "12"
& $Py "$Root\ai\train_range.py" *> "$Logs\ai-range.log"
Write-Log ("range read: exit $LASTEXITCODE; " + ((Get-Content "$Logs\ai-range.log" | Select-String -Pattern "tested .* coins;" | ForEach-Object { $_.Line.Trim() }) -join " | "))
& $Py "$Root\ai\train_market_first.py" *> "$Logs\ai-market-first.log"
Write-Log ("market first-move: exit $LASTEXITCODE; " + ((Get-Content "$Logs\ai-market-first.log" | Select-String -Pattern "^\d+[mh] " | ForEach-Object { $_.Line.Trim() }) -join " | "))

# Sundays: the big test on every coin (walk-forward), from the coin tables the training
# above saved, so it needs no rebuild. Results: E:\Kixo AI Results\<date>\big-test.html.
if ((Get-Date).DayOfWeek -eq "Sunday") {
    $env:KIXO_EXTRA_DAYS = "0"
    & $Py "$Root\ai\big_test.py" *> "$Logs\ai-bigtest-120.log"
    Write-Log ("big test 2 min: " + ((Get-Content "$Logs\ai-bigtest-120.log" | Select-String -Pattern "^TESTED" | ForEach-Object { $_.Line.Trim() }) -join " "))
    $env:KIXO_WINDOW = "30"
    $env:KIXO_EXTRA_DAYS = "10"
    & $Py "$Root\ai\big_test.py" *> "$Logs\ai-bigtest-30.log"
    Write-Log ("big test 30 s: " + ((Get-Content "$Logs\ai-bigtest-30.log" | Select-String -Pattern "^TESTED" | ForEach-Object { $_.Line.Trim() }) -join " "))
    Remove-Item Env:KIXO_WINDOW -ErrorAction SilentlyContinue
}

& $Py "$Root\ai\strategy_lab.py" *> "$Logs\ai-lab.log"
if ($LASTEXITCODE -ne 0) { Write-Log "strategy lab failed: see ai-lab.log"; exit 1 }
$lab = (Get-Content "$Logs\ai-lab.log" | Select-String -Pattern "current Auto trade" | Select-Object -First 1 | ForEach-Object { $_.Line.Trim() })
Write-Log "lab: $lab"

# Kixo Shield: the rug cover's honest test and its pricing table (shield_price.json, sent
# to the server with the models). A failed test keeps yesterday's table.
& $Py "$Root\ai\shield_test.py" *> "$Logs\ai-shield.log"
if ($LASTEXITCODE -ne 0) { Write-Log "shield test failed: see ai-shield.log (yesterday's prices stay)" }
else { Write-Log ("shield: " + ((Get-Content "$Logs\ai-shield.log" | Select-String -Pattern "^SHIELD" | ForEach-Object { $_.Line.Trim() }) -join " ")) }
Write-Log "done; the AI service switches to the new models within a minute"

# The server (demo.kixo.trade) gets the new models too; its AI service reloads them by itself.
$Bash = "C:\Program Files\Git\bin\bash.exe"
if (Test-Path $Bash) {
    & $Bash -lc "cd '/e/Moxnexa Trade' && bash scripts/vps-deploy.sh --models --no-code" *> "$Logs\vps-models.log"
    if ($LASTEXITCODE -eq 0) { Write-Log "models sent to the server" } else { Write-Log "sending models to the server failed: see vps-models.log" }
}
