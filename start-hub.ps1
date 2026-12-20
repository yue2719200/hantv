[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectRoot

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
  Write-Host "Node.js 20 or newer is required. Install it from https://nodejs.org/ and run this script again." -ForegroundColor Red
  exit 1
}

$nodeVersion = (& node --version).Trim()
if ($nodeVersion -notmatch '^v(\d+)\.') {
  Write-Host "Unable to read the Node.js version: $nodeVersion" -ForegroundColor Red
  exit 1
}

$nodeMajor = [int]$Matches[1]
if ($nodeMajor -lt 20) {
  Write-Host "Node.js 20 or newer is required; found $nodeVersion." -ForegroundColor Red
  exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "npm was not found. Reinstall Node.js with npm included." -ForegroundColor Red
  exit 1
}

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules"))) {
  Write-Host "[YuanXuan TV] Installing dependencies with npm ci..."
  & npm ci
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[YuanXuan TV] npm ci failed. Fix the error above and try again." -ForegroundColor Red
    exit $LASTEXITCODE
  }
}

Write-Host "[YuanXuan TV] Node.js $nodeVersion is ready."
Write-Host "[YuanXuan TV] Starting Hub (default: http://localhost:8787) ..."
Write-Host "[YuanXuan TV] Press Ctrl+C to stop."

& node src/server.mjs
exit $LASTEXITCODE
