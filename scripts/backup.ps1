# MAKOS backup (Windows PowerShell)
#   pwsh scripts/backup.ps1 [output-dir]
param([string]$Out = "./backups")
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$file = Join-Path $Out "makos-backup-$stamp.zip"
Compress-Archive -Path "data", "storage" -DestinationPath $file -Force
Write-Host "Backup written: $file"
Write-Host "Keep this file (and the MAKOS_SECRET from .env) in safe company storage."
