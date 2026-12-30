# ─────────────────────────────────────────────────────────────────────────────
# MAKOS installer (Windows PowerShell) — canonical self-hosted setup.
#   pwsh scripts/install.ps1     (from the repository root)
# ─────────────────────────────────────────────────────────────────────────────
$ErrorActionPreference = "Stop"

function Die($msg) { Write-Host "X $msg" -ForegroundColor Red; exit 1 }

try { docker compose version | Out-Null } catch { Die "Docker Desktop with Compose v2 is required." }
if (-not (Test-Path "compose.yaml")) { Die "Run this script from the MAKOS repository root." }

Write-Host "> Configuring environment" -ForegroundColor Cyan
if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  $secret = -join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Max 16) })
  (Get-Content ".env") -replace '^#\s*MAKOS_SECRET=.*$', "MAKOS_SECRET=$secret" -replace '^MAKOS_SECRET=$', "MAKOS_SECRET=$secret" | Set-Content ".env"
  Write-Host "  Generated a unique MAKOS_SECRET in .env"
} else {
  Write-Host "  .env already exists - leaving it untouched."
}

Write-Host "> Starting MAKOS" -ForegroundColor Cyan
docker compose up -d --wait
if ($LASTEXITCODE -ne 0) { Die "Compose failed. See: docker compose logs makos" }

Write-Host ""
Write-Host "MAKOS is running -> http://localhost:3000" -ForegroundColor Green
Write-Host "First run: open Organization -> Company to register your company,"
Write-Host "then connect your databases in Organization -> Data Providers."
