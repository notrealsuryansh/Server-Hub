param(
  [Parameter(Mandatory = $true)]
  [string]$FilePath
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $FilePath)) {
  throw "Target file for signing not found: $FilePath"
}

$pfxPath = $env:WINDOWS_PFX_PATH
$pfxPassword = $env:WINDOWS_CERTIFICATE_PASSWORD
$timestampUrl = if ($env:WINDOWS_TIMESTAMP_URL) { $env:WINDOWS_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }

if (-not $pfxPath -or -not (Test-Path -LiteralPath $pfxPath)) {
  throw "WINDOWS_PFX_PATH is missing or does not exist."
}
if (-not $pfxPassword) {
  throw "WINDOWS_CERTIFICATE_PASSWORD is missing."
}

$signtool = $null
$sdkCmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
if ($sdkCmd) {
  $signtool = $sdkCmd.Source
} else {
  $kitsRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
  if (Test-Path -LiteralPath $kitsRoot) {
    $found = Get-ChildItem -LiteralPath $kitsRoot -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
      Sort-Object FullName -Descending |
      Select-Object -First 1
    if ($found) {
      $signtool = $found.FullName
    }
  }
}

if (-not $signtool) {
  throw "signtool.exe not found. Install the Windows 10/11 SDK."
}

Write-Host "Signing (PFX SHA-256 + RFC3161 timestamp): $FilePath"
& $signtool sign /f $pfxPath /p $pfxPassword /fd SHA256 /tr $timestampUrl /td SHA256 $FilePath
if ($LASTEXITCODE -ne 0) {
  throw "signtool.exe failed with exit code $LASTEXITCODE for $FilePath"
}
