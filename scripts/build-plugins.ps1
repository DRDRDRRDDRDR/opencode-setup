#Requires -Version 5.1
<#
.SYNOPSIS
  Build every local plugin in this repository.

.DESCRIPTION
  One implementation of the build steps, used by install.ps1, by developers
  locally, and by the GitHub Actions workflows. Keeping it in one place means
  CI cannot drift from what a real install does.

  For each plugin directory under plugins/:
    - bun install   (skipped with -SkipInstall)
    - bun run build (only when package.json defines a build script)

  Then it verifies that every plugin's declared entry point actually exists on
  disk. A plugin whose main points at dist/index.js but never gets built is the
  exact failure this check exists to catch.

.PARAMETER Root
  Repository root. Defaults to the parent of this script.

.PARAMETER SkipInstall
  Skip bun install (use when node_modules is already populated, e.g. from a
  prebuilt bundle).

.PARAMETER RequireDist
  Fail if a plugin declares a build script but produces no output. Default on in
  CI; local runs tolerate missing dist only when -SkipBuild was requested.

.PARAMETER SkipBuild
  Skip bun run build entirely.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\build-plugins.ps1
#>
[CmdletBinding()]
param(
  [string]$Root,
  [switch]$SkipInstall,
  [switch]$SkipBuild,
  [switch]$RequireDist
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

if (-not $Root) {
  if ($PSScriptRoot) { $Root = Split-Path -Parent $PSScriptRoot }
  else { $Root = (Get-Location).Path }
}
$Root = $Root.TrimEnd('\')

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "    ok   $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    ..   $Text" -ForegroundColor DarkGray }
function Write-Warn2([string]$Text) { Write-Host "    warn $Text" -ForegroundColor Yellow }

# Native tools write warnings to stderr, and Windows PowerShell 5.1 turns any
# stderr output into a terminating error under $ErrorActionPreference = "Stop".
# Run them in a child process and read the exit code explicitly.
function Invoke-Child {
  param([string]$Command)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & cmd /c "$Command 2>&1"
    $code = $LASTEXITCODE
    return [pscustomobject]@{
      ExitCode = $code
      Output   = ($output | Out-String).Trim()
    }
  }
  finally {
    $ErrorActionPreference = $previous
  }
}

$pluginsDir = Join-Path $Root "plugins"
if (-not (Test-Path $pluginsDir)) {
  throw "plugins directory not found under $Root"
}

$bun = Get-Command bun -ErrorAction SilentlyContinue
if (-not $bun) {
  $bunHome = Join-Path $env:USERPROFILE ".bun\bin\bun.exe"
  if (Test-Path $bunHome) {
    $env:PATH = (Split-Path $bunHome) + ";" + $env:PATH
    $bun = Get-Command bun -ErrorAction SilentlyContinue
  }
}
if (-not $bun) {
  throw "Bun is required to build the plugins - https://bun.sh"
}

$version = (Invoke-Child "bun --version").Output
Write-Step "Bun $version"
Write-Note "root: $Root"

# A corrupted bun cache hands the wrong package tree to every install, and the
# failure surfaces much later as `Cannot find module` or a build that used to
# pass. Check before installing, so a bad entry is repaired instead of baked in.
$cacheCheck = Join-Path $PSScriptRoot "check-bun-cache.mjs"
if ((Test-Path $cacheCheck) -and -not $SkipInstall) {
  Write-Step "bun cache"
  $probe = Invoke-Child "node `"$cacheCheck`" --json"
  $cacheFixable = $true
  try {
    # Bun's cache directory, and node's warnings, do not belong to the JSON:
    # keep only the object that starts at the first `{`.
    $raw = $probe.Output
    $start = $raw.IndexOf("{")
    if ($start -lt 0) { throw "no JSON in cache check output" }
    $cacheState = ($raw.Substring($start) | ConvertFrom-Json)
    $corrupt = @($cacheState.corrupt)
  }
  catch {
    $cacheFixable = $false
    $corrupt = @()
    Write-Warn2 "cache check failed to parse; continuing without it"
  }
  if ($corrupt.Count -gt 0) {
    Write-Warn2 "$($corrupt.Count) corrupted cache entries"
    $corrupt | Select-Object -First 10 | ForEach-Object {
      Write-Host "        $($_.display): expected $($_.expected), found $($_.found)" -ForegroundColor DarkGray
    }
    if ($corrupt.Count -gt 10) { Write-Host "        ... and $($corrupt.Count - 10) more" -ForegroundColor DarkGray }
    $repair = Invoke-Child "node `"$cacheCheck`" --fix"
    if ($repair.ExitCode -eq 0) {
      Write-Ok "corrupted entries removed; installs will re-extract them"
    }
    else {
      Write-Warn2 "cache repair exited $($repair.ExitCode)"
      $repair.Output -split "`r?`n" | Select-Object -Last 8 | ForEach-Object { Write-Host "        $_" -ForegroundColor DarkGray }
    }
  }
  elseif ($cacheFixable) {
    Write-Ok "clean ($($cacheState.scanned.packages) packages)"
  }
}

$failed = @()
$built = @()
$skipped = @()

foreach ($dir in (Get-ChildItem $pluginsDir -Directory | Sort-Object Name)) {
  $name = $dir.Name
  $pkgFile = Join-Path $dir.FullName "package.json"
  if (-not (Test-Path $pkgFile)) {
    Write-Warn2 "$name has no package.json, skipped"
    $skipped += $name
    continue
  }

  $pkg = Get-Content $pkgFile -Raw | ConvertFrom-Json
  Write-Step $name

  if (-not $SkipInstall) {
    Push-Location $dir.FullName
    try {
      # --frozen-lockfile: node_modules must match the committed lockfile, so a
      # corrupted cache entry fails the install here instead of silently
      # installing a package version the lockfile never asked for.
      $install = Invoke-Child "bun install --frozen-lockfile --silent"
      if ($install.ExitCode -ne 0) {
        Write-Warn2 "bun install exited $($install.ExitCode)"
        $install.Output -split "`r?`n" | Select-Object -Last 10 | ForEach-Object { Write-Host "        $_" -ForegroundColor DarkGray }
        $failed += "$name (install)"
        continue
      }
      Write-Ok "deps installed"
    }
    finally {
      Pop-Location
    }
  }
  else {
    Write-Note "install skipped"
  }

  if ($pkg.scripts -and $pkg.scripts.build -and -not $SkipBuild) {
    Push-Location $dir.FullName
    try {
      $build = Invoke-Child "bun run build"
      if ($build.ExitCode -ne 0) {
        Write-Warn2 "bun run build exited $($build.ExitCode)"
        $build.Output -split "`r?`n" | Select-Object -Last 12 | ForEach-Object { Write-Host "        $_" -ForegroundColor DarkGray }
        $failed += "$name (build)"
        continue
      }
      Write-Ok "built"
      $built += $name
    }
    finally {
      Pop-Location
    }
  }
  elseif ($pkg.scripts -and $pkg.scripts.build) {
    Write-Note "build skipped"
  }
  else {
    Write-Note "no build script (runs from source)"
  }

  # The entry point must resolve, whether it is dist/ or src/.
  $entry = $pkg.main
  if (-not $entry -and $pkg.exports -is [string]) { $entry = $pkg.exports }
  if ($entry -is [string]) {
    $entryPath = Join-Path $dir.FullName ($entry -replace '^\./', '')
    if (-not (Test-Path $entryPath)) {
      Write-Warn2 "entry point missing: $entry"
      $failed += "$name (entry)"
    }
  }

  # Declared GUI bundles must exist too, or the desktop app loads a dead path.
  if ($pkg.exports -and $pkg.exports.'./gui-experimental') {
    $gui = $pkg.exports.'./gui-experimental' -replace '^\./', ''
    if (-not (Test-Path (Join-Path $dir.FullName $gui))) {
      Write-Warn2 "gui bundle missing: $gui"
      if ($RequireDist) { $failed += "$name (gui)" }
    }
  }
}

Write-Host ""
if ($failed.Count -gt 0) {
  Write-Host "FAILED:" -ForegroundColor Red
  $failed | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
  exit 1
}

# bun install rewrites node_modules/dsh-providers-hub from the registry, which
# drops the local patches (codearts transient rate limits, the v4.1 sg/1017
# merge, and the closed-provider aggregate gate). Re-apply them after every
# install so a clean checkout still ships the fixes.
$patchScript = Join-Path $PSScriptRoot "patch-dsh-providers-hub.mjs"
$hubPlugin = Join-Path $pluginsDir "opencode-providers-hub"
if ((Test-Path $patchScript) -and (Test-Path $hubPlugin)) {
  Write-Step "patch dsh-providers-hub"
  Push-Location $hubPlugin
  try {
    $patch = Invoke-Child "node `"$patchScript`""
    if ($patch.ExitCode -ne 0) {
      Write-Warn2 "patch exited $($patch.ExitCode)"
      $patch.Output -split "`r?`n" | Select-Object -Last 10 | ForEach-Object { Write-Host "        $_" -ForegroundColor DarkGray }
      Write-Host "FAILED:" -ForegroundColor Red
      Write-Host "  opencode-providers-hub (patch)" -ForegroundColor Red
      exit 1
    }
    Write-Ok $patch.Output.Trim()
  }
  finally {
    Pop-Location
  }
}

Write-Host "All plugins OK." -ForegroundColor Green
Write-Host "  built:   $($built.Count) $($built -join ', ')"
Write-Host "  skipped: $($skipped.Count)"
exit 0
