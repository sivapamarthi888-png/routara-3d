<#
.SYNOPSIS
    Re-opens a public HTTPS/WSS tunnel to the local ROUTARA 3D backend.

.DESCRIPTION
    The production frontend lives on Vercel, but the FastAPI simulation backend has
    to run somewhere long-lived. On this machine that is a Cloudflare quick tunnel.

    A quick tunnel hostname changes every restart, so after running this script you
    must refresh the two Vercel environment variables and redeploy:

        cd frontend
        npx vercel env rm   VITE_API_BASE production
        npx vercel env add  VITE_API_BASE production     # https://<tunnel-host>
        npx vercel env rm   VITE_WS_URL production
        npx vercel env add  VITE_WS_URL production       # wss://<tunnel-host>/ws
        npx vercel --prod

    For a permanent backend URL, deploy backend/ to Render instead (see README).

.PARAMETER Cloudflared
    Path to cloudflared.exe. Defaults to the copy in %TEMP%\opencode, then PATH.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\start-tunnel.ps1
#>
param(
    [string]$Cloudflared = "",
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$localBase = "http://127.0.0.1:$Port"

# --- locate cloudflared ---
if (-not $Cloudflared) {
    $candidates = @(
        (Join-Path $env:TEMP "opencode\cloudflared.exe"),
        (Join-Path $env:LOCALAPPDATA "cloudflared\cloudflared.exe")
    )
    foreach ($c in $candidates) { if (Test-Path $c) { $Cloudflared = $c; break } }
    if (-not $Cloudflared) {
        $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
        if ($cmd) { $Cloudflared = $cmd.Source }
    }
}
if (-not $Cloudflared -or -not (Test-Path $Cloudflared)) {
    throw "cloudflared.exe not found. Download it from https://github.com/cloudflare/cloudflared/releases and pass -Cloudflared <path>."
}

# --- backend must already be running ---
Write-Host "==> Checking backend on $localBase" -ForegroundColor Cyan
try {
    $health = Invoke-RestMethod -Uri "$localBase/health" -TimeoutSec 5
    if ($health.status -ne "healthy") { throw "unexpected health response" }
} catch {
    throw "Backend is not responding on $localBase. Start it first:  cd backend; python -m app.main"
}
Write-Host "    backend healthy" -ForegroundColor Green

# --- start tunnel ---
$toolsDir = Join-Path $env:TEMP "opencode"
New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
$stamp = [guid]::NewGuid().ToString("N")
$log = Join-Path $toolsDir "cloudflared-$stamp.log"

Write-Host "==> Opening Cloudflare quick tunnel" -ForegroundColor Cyan
$proc = Start-Process -FilePath $Cloudflared `
    -ArgumentList "tunnel", "--url", $localBase, "--no-autoupdate", "--logfile", $log, "--loglevel", "info" `
    -RedirectStandardOutput (Join-Path $toolsDir "cloudflared-$stamp.out") `
    -RedirectStandardError (Join-Path $toolsDir "cloudflared-$stamp.err") `
    -WindowStyle Hidden -PassThru

$publicUrl = $null
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    try {
        $text = Get-Content $log -Raw -ErrorAction Stop
        if ($text -match "https://[a-z0-9-]+\.trycloudflare\.com") { $publicUrl = $Matches[0]; break }
    } catch { }
    if ($proc.HasExited) { throw "cloudflared exited early - see $log" }
}
if (-not $publicUrl) { throw "Timed out waiting for the tunnel URL - see $log" }

$wsUrl = ($publicUrl -replace "^https://", "wss://") + "/ws"

Write-Host ""
Write-Host "Public backend ready" -ForegroundColor Green
Write-Host "  VITE_API_BASE = $publicUrl"
Write-Host "  VITE_WS_URL   = $wsUrl"
Write-Host ""
Write-Host "Update Vercel and redeploy:" -ForegroundColor Cyan
Write-Host "  cd frontend"
Write-Host "  npx vercel env rm  VITE_API_BASE production"
Write-Host "  npx vercel env add VITE_API_BASE production    # $publicUrl"
Write-Host "  npx vercel env rm  VITE_WS_URL production"
Write-Host "  npx vercel env add VITE_WS_URL production      # $wsUrl"
Write-Host "  npx vercel --prod"
Write-Host ""
Write-Host "cloudflared PID $($proc.Id) - stop it to close the tunnel." -ForegroundColor Yellow
