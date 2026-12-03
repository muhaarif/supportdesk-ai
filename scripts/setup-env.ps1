# Creates .env from .env.example with freshly generated random secrets.
#   powershell -ExecutionPolicy Bypass -File scripts/setup-env.ps1          # only if .env doesn't exist
#   powershell -ExecutionPolicy Bypass -File scripts/setup-env.ps1 -Force   # overwrite (new secrets)
# Secrets are hex, so they are safe inside connection URLs. Nothing is printed.
param([switch]$Force)

$root = Split-Path -Parent $PSScriptRoot
$example = Join-Path $root '.env.example'
$target = Join-Path $root '.env'

if ((Test-Path $target) -and -not $Force) {
  Write-Host ".env already exists; leaving it unchanged (use -Force to regenerate secrets)."
  exit 0
}

function New-Secret([int]$bytes) {
  $buf = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  -join ($buf | ForEach-Object { $_.ToString('x2') })
}

$sizes = @{ POSTGRES_PASSWORD = 24; APP_DB_PASSWORD = 24; REDIS_PASSWORD = 24; JWT_ACCESS_SECRET = 48 }
$lines = Get-Content $example | ForEach-Object {
  if ($_ -match '^([A-Z_]+)=REPLACE_ME$' -and $sizes.ContainsKey($matches[1])) { "$($matches[1])=$(New-Secret $sizes[$matches[1]])" } else { $_ }
}
[System.IO.File]::WriteAllLines($target, $lines)
Write-Host "Created .env with new random secrets. If the database already exists with other passwords,"
Write-Host "reset it with: docker compose down -v   (deletes local data), then docker compose up -d."
