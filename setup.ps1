<#
.SYNOPSIS
  Deploy opencode-setup to this machine.

.DESCRIPTION
  1. Replace <ROOT> / <HOME> placeholders in config/opencode.jsonc
  2. Copy config and skills into ~/.config/opencode
  3. Run bun install + build for the local plugins

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\setup.ps1
#>
param(
  [switch]$SkipBuild,
  [string]$ConfigDir = "$env:USERPROFILE\.config\opencode"
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

Write-Host "== opencode-setup ==" -ForegroundColor Cyan
Write-Host "root:   $root"
Write-Host "config: $ConfigDir"

if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  Write-Host "ERROR: Bun is required - https://bun.sh" -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Force $ConfigDir | Out-Null
$cfgSrc = Join-Path $root "config\opencode.jsonc"
$cfgDst = Join-Path $ConfigDir "opencode.jsonc"

if (Test-Path $cfgDst) {
  $bak = "$cfgDst.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  Copy-Item $cfgDst $bak
  Write-Host "backup: $bak" -ForegroundColor Yellow
}

$text = [System.IO.File]::ReadAllText($cfgSrc, [System.Text.Encoding]::UTF8)
$text = $text.Replace("<ROOT>", $root.Replace("\", "/"))
$text = $text.Replace("<HOME>", $env:USERPROFILE.Replace("\", "/"))
[System.IO.File]::WriteAllText($cfgDst, $text, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "config written" -ForegroundColor Green

if (-not $SkipBuild) {
  $plugins = @(
    "opencode-goal-tools",
    "opencode-mcp-connector",
    "opencode-providers-hub",
    "opencode-schema-sanitize",
    "opencode-self-restart"
  )
  foreach ($p in $plugins) {
    $dir = Join-Path $root "plugins\$p"
    if (-not (Test-Path $dir)) {
      Write-Host "skip $p (missing)"
      continue
    }
    Write-Host "building $p ..." -ForegroundColor Cyan
    Push-Location $dir
    try {
      # bun prints its command echo to stderr; redirecting it with 2>&1 turns
      # that into a terminating error under $ErrorActionPreference = "Stop".
      # Run it in a child process instead and check the exit code.
      $q = { param($cmd) & cmd /c "$cmd 2>&1" | Out-Null; $LASTEXITCODE }
      & cmd /c "bun install --silent >nul 2>&1"
      $pkgFile = Join-Path $dir "package.json"
      if (Test-Path $pkgFile) {
        $pkg = Get-Content $pkgFile -Raw | ConvertFrom-Json
        if ($pkg.scripts.build) {
          & cmd /c "bun run build >nul 2>&1"
          if ($LASTEXITCODE -ne 0) {
            Write-Host "  $p build exited $LASTEXITCODE" -ForegroundColor Yellow
          } else {
            Write-Host "  $p ok" -ForegroundColor Green
          }
        }
      }
    } catch {
      Write-Host "  $p build failed: $_" -ForegroundColor Yellow
    } finally {
      Pop-Location
    }
  }
}

$skillsSrc = Join-Path $root "config\skills"
$skillsDst = Join-Path $ConfigDir "skills"
if (Test-Path $skillsSrc) {
  New-Item -ItemType Directory -Force $skillsDst | Out-Null
  Get-ChildItem $skillsSrc -Directory | ForEach-Object {
    $target = Join-Path $skillsDst $_.Name
    if (-not (Test-Path $target)) {
      Copy-Item $_.FullName $target -Recurse
      Write-Host "skill added: $($_.Name)"
    } else {
      Write-Host "skill exists, skip: $($_.Name)" -ForegroundColor DarkGray
    }
  }
}

Write-Host ""
Write-Host "Done. Start with:" -ForegroundColor Green
Write-Host "  $root\opencode\opencode.exe"
