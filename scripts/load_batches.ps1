<#
.SYNOPSIS
  Loads every batch_*.sql.gz file (the full xd-corpus dataset, ~3.9M rows)
  into your D1 database, in order. PowerShell port of scripts/load_batches.sh
  (no bash/WSL required).

.USAGE
  ./scripts/load_batches.ps1 -Mode --local    # test against local D1 emulation first
  ./scripts/load_batches.ps1 -Mode --remote   # load into your real Cloudflare D1
#>

param(
    [string]$Mode = "--local"
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BatchDir  = Join-Path $ScriptDir "..\db\xd_batches" | Resolve-Path -ErrorAction SilentlyContinue

if (-not $BatchDir -or -not (Test-Path $BatchDir)) {
    Write-Error "No batch files found at $ScriptDir\..\db\xd_batches"
    exit 1
}

$BatchFiles = Get-ChildItem -Path $BatchDir -Filter "batch_*.sql.gz" | Sort-Object Name
$count = $BatchFiles.Count

if ($count -eq 0) {
    Write-Error "No batch_*.sql.gz files found in $BatchDir"
    exit 1
}

Write-Host "Found $count batch files. Loading with mode $Mode ..."

$TmpFile = Join-Path $env:TEMP "pratclue_batch_temp.sql"

$i = 0
foreach ($f in $BatchFiles) {
    $i++
    Write-Host "[$i/$count] $($f.Name)"

    # Decompress .gz -> temp .sql file using .NET GZipStream (no external tools needed)
    $inStream  = [System.IO.File]::OpenRead($f.FullName)
    $gzStream  = New-Object System.IO.Compression.GzipStream($inStream, [System.IO.Compression.CompressionMode]::Decompress)
    $outStream = [System.IO.File]::Create($TmpFile)
    $gzStream.CopyTo($outStream)
    $outStream.Close()
    $gzStream.Close()
    $inStream.Close()

    # Load into D1
    npx wrangler d1 execute pratclue-db $Mode --file="$TmpFile"

    if ($LASTEXITCODE -ne 0) {
        Write-Error "wrangler failed on batch $($f.Name) (exit code $LASTEXITCODE). Stopping."
        exit 1
    }
}

Remove-Item -Force $TmpFile -ErrorAction SilentlyContinue
Write-Host "Done. Loaded $count batch files (~3.9M clue-answer pairs)."
