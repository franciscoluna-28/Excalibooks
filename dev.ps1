$ErrorActionPreference = "Continue"

$root = $PSScriptRoot
$apiDir = Join-Path $root "api"
$webDir = Join-Path $root "web"
$composeFile = Join-Path $root "docker-compose.yml"

$databaseUrl = if ($env:DATABASE_URL) {
    $env:DATABASE_URL
} else {
    "postgres://excalibooks:excalibooks@localhost:5432/excalibooks?sslmode=disable"
}
$env:DATABASE_URL = $databaseUrl

function Assert-Exit {
    param([int]$Code, [string]$Message)
    if ($Code -ne 0) {
        throw $Message
    }
}

if (-not (Test-Path -LiteralPath (Join-Path $webDir "node_modules"))) {
    throw "web/node_modules is missing. Run 'npm install' in web first."
}

Write-Host "[dev] checking Docker engine..."
docker info *> $null
Assert-Exit $LASTEXITCODE "Docker engine is not running. Start Docker Desktop and retry."

Write-Host "[dev] starting Postgres and MinIO..."
docker compose -f $composeFile up -d postgres minio
Assert-Exit $LASTEXITCODE "Could not start Postgres/MinIO."

Write-Host "[dev] waiting for Postgres..."
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    docker compose -f $composeFile exec -T postgres pg_isready -U excalibooks *> $null
    if ($LASTEXITCODE -eq 0) {
        $ready = $true
        break
    }
    Start-Sleep -Seconds 1
}
if (-not $ready) {
    throw "Postgres did not become ready in time."
}

Write-Host "[dev] waiting for MinIO..."
$minioReady = $false
for ($i = 0; $i -lt 60; $i++) {
    try {
        Invoke-WebRequest "http://localhost:9000/minio/health/live" -UseBasicParsing | Out-Null
        $minioReady = $true
        break
    }
    catch {
        Start-Sleep -Seconds 1
    }
}
if (-not $minioReady) {
    throw "MinIO did not become ready in time."
}

Write-Host "[dev] ensuring S3 bucket..."
docker compose -f $composeFile exec -T minio mcli alias set local http://127.0.0.1:9000 excalibooks excalibooks *> $null
Assert-Exit $LASTEXITCODE "Could not configure the S3 alias."
docker compose -f $composeFile exec -T minio mcli mb --ignore-existing local/excalibooks *> $null
Assert-Exit $LASTEXITCODE "Could not create the S3 bucket."
docker compose -f $composeFile exec -T minio mcli anonymous set download local/excalibooks *> $null
Assert-Exit $LASTEXITCODE "Could not make the S3 bucket public."

Write-Host "[dev] applying migrations..."
Push-Location $apiDir
try {
    go tool goose -dir migrations postgres $databaseUrl up 2>&1 | ForEach-Object { Write-Host $_ }
    Assert-Exit $LASTEXITCODE "Database migration failed."
}
finally {
    Pop-Location
}

$api = $null
$web = $null
try {
    Write-Host "[dev] starting API and web dev server..."
    $api = Start-Process -FilePath "go" -ArgumentList @("run", ".") -WorkingDirectory $apiDir -PassThru -NoNewWindow
    $web = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev") -WorkingDirectory $webDir -PassThru -NoNewWindow

    Write-Host ""
    Write-Host "  API  http://localhost:8080"
    Write-Host "  Web  http://localhost:3000"
    Write-Host ""
    Write-Host "Press Ctrl+C to stop the API and web. Postgres and MinIO stay running."
    Write-Host "Stop infrastructure later with: docker compose stop postgres minio"
    Write-Host ""

    Wait-Process -Id $api.Id, $web.Id
}
finally {
    Write-Host ""
    Write-Host "[dev] stopping API and web..."
    foreach ($process in @($web, $api)) {
        if ($process -and -not $process.HasExited) {
            & taskkill /PID $process.Id /T /F *> $null
        }
    }
}
