<#
.SYNOPSIS
  Universal build script for ServerHub (Frontend, Embedded Sidecar Backend, and Tauri v2 Desktop App).

.DESCRIPTION
  Builds ServerHub into a standalone, universal desktop package (Windows/macOS/Linux) or web bundle.
  Works on Windows PowerShell 5.1+ as well as PowerShell 7 (pwsh) on Windows, macOS, and Linux.

.EXAMPLE
  .\build.ps1
  .\build.ps1 -Target windows -Clean
  .\build.ps1 -Target web-only -SkipTests
  .\build.ps1 -Target macos-arm64 -Bundles dmg
#>
[CmdletBinding()]
param(
  [ValidateSet('auto', 'windows', 'macos-arm64', 'macos-x64', 'linux', 'linux-arm64', 'web-only')]
  [string]$Target = 'auto',

  [string]$Bundles = 'all',

  [switch]$SkipTauri,

  [switch]$SkipSidecar,

  [switch]$SkipTests,

  [switch]$Clean
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

function Write-Step([string]$Message) {
  Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Assert-Command([string]$Name, [string]$InstallHint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command '$Name' was not found. $InstallHint"
  }
}

function Resolve-TargetTriple([string]$RequestedTarget) {
  switch ($RequestedTarget) {
    'windows'     { return 'x86_64-pc-windows-msvc' }
    'macos-arm64' { return 'aarch64-apple-darwin' }
    'macos-x64'   { return 'x86_64-apple-darwin' }
    'linux'       { return 'x86_64-unknown-linux-gnu' }
    'linux-arm64' { return 'aarch64-unknown-linux-gnu' }
    default {
      if (Get-Command rustc -ErrorAction SilentlyContinue) {
        $rustcInfo = & rustc -vV
        $hostLine = $rustcInfo | Where-Object { $_ -like 'host:*' } | Select-Object -First 1
        if ($hostLine) {
          return ($hostLine -replace '^host:\s*', '').Trim()
        }
      }
      if ($IsWindows -or $env:OS -eq 'Windows_NT') { return 'x86_64-pc-windows-msvc' }
      if ($IsMacOS) {
        $arch = (& uname -m).Trim()
        if ($arch -eq 'arm64') { return 'aarch64-apple-darwin' }
        return 'x86_64-apple-darwin'
      }
      $linuxArch = (& uname -m).Trim()
      if ($linuxArch -eq 'aarch64' -or $linuxArch -eq 'arm64') { return 'aarch64-unknown-linux-gnu' }
      return 'x86_64-unknown-linux-gnu'
    }
  }
}

Write-Host "ServerHub Universal Build Pipeline" -ForegroundColor Magenta
Write-Host "Workspace: $RootDir | Target: $Target" -ForegroundColor DarkGray

Assert-Command 'node' 'Install Node.js 22+ from https://nodejs.org/'
Assert-Command 'npm'  'Install npm (bundled with Node.js 22+).'

if ($Clean) {
  Write-Step 'Cleaning build artifacts (dist & src-tauri/binaries)'
  if (Test-Path 'dist') { Remove-Item -Recurse -Force 'dist' }
  Get-ChildItem -Path 'src-tauri/binaries' -Filter 'serverhub-backend*' -ErrorAction SilentlyContinue | Remove-Item -Force
}

if (-not (Test-Path 'node_modules')) {
  Write-Step 'Installing Node dependencies'
  if (Test-Path 'package-lock.json') {
    & npm ci
  } else {
    & npm install
  }
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
}

if (-not $SkipTests) {
  Write-Step 'Running TypeScript verification (npm run lint)'
  & npm run lint
  if ($LASTEXITCODE -ne 0) { throw 'TypeScript check failed.' }
}

Write-Step 'Building React frontend bundle (dist/)'
& npm run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }

if ($Target -eq 'web-only' -or $SkipTauri) {
  if (-not $SkipSidecar -and $Target -ne 'web-only') {
    $resolvedTriple = Resolve-TargetTriple $Target
    Write-Step "Building standalone backend sidecar ($resolvedTriple)"
    & node scripts/build-sidecar.mjs --target $resolvedTriple
    if ($LASTEXITCODE -ne 0) { throw 'Sidecar build failed.' }
  }
  Write-Step 'Web/frontend build complete'
  Write-Host "Frontend output: $(Join-Path $RootDir 'dist')" -ForegroundColor Green
  exit 0
}

$resolvedTriple = Resolve-TargetTriple $Target

if (-not $SkipSidecar) {
  Write-Step "Building embedded backend sidecar binary ($resolvedTriple)"
  & node scripts/build-sidecar.mjs --target $resolvedTriple
  if ($LASTEXITCODE -ne 0) { throw 'Backend sidecar compilation failed.' }
}

Write-Step 'Checking Rust & Tauri v2 desktop toolchain'
Assert-Command 'rustc' 'Install Rust via https://rustup.rs/'
Assert-Command 'cargo' 'Install Cargo via https://rustup.rs/'

$tauriArgs = @('build', '--target', $resolvedTriple)
if ($Bundles -ne 'all') {
  $tauriArgs += @('--bundles', $Bundles)
}

$hasCargoTauri = $false
try {
  & cargo tauri --version *> $null
  if ($LASTEXITCODE -eq 0) { $hasCargoTauri = $true }
} catch {
  $hasCargoTauri = $false
}

Write-Step "Building universal Tauri v2 desktop package ($resolvedTriple)"
if ($hasCargoTauri) {
  & cargo tauri @tauriArgs
} elseif (Test-Path (Join-Path $RootDir 'node_modules/@tauri-apps/cli')) {
  & npm exec --yes -- tauri @tauriArgs
} else {
  Write-Host 'cargo-tauri and local @tauri-apps/cli not found; invoking via npx @tauri-apps/cli...' -ForegroundColor Yellow
  & npx --yes @tauri-apps/cli @tauriArgs
}
if ($LASTEXITCODE -ne 0) { throw 'Tauri desktop build failed.' }

$bundleDir = Join-Path $RootDir "src-tauri/target/$resolvedTriple/release/bundle"
if (-not (Test-Path $bundleDir)) {
  $bundleDir = Join-Path $RootDir 'src-tauri/target/release/bundle'
}

Write-Step 'Build succeeded'
Write-Host "Desktop installers/bundles available under: $bundleDir" -ForegroundColor Green
