$ErrorActionPreference = "Stop"

$root = $PSScriptRoot
$webDir = Join-Path $root "web"

if (-not (Test-Path -LiteralPath (Join-Path $webDir "node_modules"))) {
    throw "web/node_modules is missing. Run 'npm install' in web first."
}

Write-Host "[dev] starting Next.js dev server..."
Write-Host ""
Write-Host "  Web  http://localhost:3000"
Write-Host ""
Write-Host "Press Ctrl+C to stop."
Write-Host ""

& npm.cmd run dev
