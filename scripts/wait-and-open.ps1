# SubtitleOS browser opener (Windows).
# Waits until the local server answers with a real page (2 consecutive OK
# responses ~1s apart, so dev cold-start 500s are not mistaken for readiness),
# then opens Google Chrome (falls back to Microsoft Edge, then the default).
param(
    [string]$Url = "http://localhost:8080",
    [int]$TimeoutSeconds = 600
)

$ErrorActionPreference = "Stop"
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$okStreak = 0

while ((Get-Date) -lt $deadline) {
    $ok = $false
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
        if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400) { $ok = $true }
    } catch {
        # Connection refused, or an HTTP error status (4xx/5xx): not ready yet.
        $ok = $false
    }

    if ($ok) {
        $okStreak = $okStreak + 1
        if ($okStreak -ge 2) { break }
    } else {
        $okStreak = 0
    }
    Start-Sleep -Seconds 1
}

try { Start-Process chrome $Url; exit 0 } catch {}
try { Start-Process msedge $Url; exit 0 } catch {}
try { Start-Process $Url;       exit 0 } catch {}
Write-Host "Please open $Url in your browser."
