<#
.SYNOPSIS
  Deploy opencode-setup to this machine.

.DESCRIPTION
  1. Replace <ROOT> / <HOME> / <CONFIG> placeholders in config/opencode.jsonc
  2. Copy config and skills into ~/.config/opencode
  3. Run bun install + build for the local plugins
  4. Install agent-purge into its auto-discovered plugin dir
  5. Seed the persona library at ~/.agent-purge

.PARAMETER SkipPurge
  Do not install agent-purge or its persona library.

.PARAMETER SkipRetc
  Do not install the retc reasoning-translator GUI plugin.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\setup.ps1
#>
param(
  [switch]$SkipBuild,
  [switch]$SkipPurge,
  [switch]$SkipRetc,
  [string]$ConfigDir = "$env:USERPROFILE\.config\opencode"
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

Write-Host "== opencode-setup ==" -ForegroundColor Cyan
Write-Host "root:   $root"
Write-Host "config: $ConfigDir"

# Bun is only needed to compile the plugins. A prebuilt bundle (one carrying
# BUILD-INFO.json with requiresBun=false) already has dist/ and node_modules, and
# install.ps1 passes -SkipBuild for it, so the check belongs inside the build
# branch. Checking unconditionally made every offline install fail on a machine
# without Bun, which is exactly the case the offline bundle exists for.
if (-not $SkipBuild -and -not (Get-Command bun -ErrorAction SilentlyContinue)) {
  Write-Host "ERROR: Bun is required to build the plugins - https://bun.sh" -ForegroundColor Red
  Write-Host "       Use the prebuilt offline bundle, or pass -SkipBuild to deploy config only." -ForegroundColor Yellow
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
$text = $text.Replace("<CONFIG>", $ConfigDir.Replace("\", "/"))
$text = $text.Replace("<HOME>", $env:USERPROFILE.Replace("\", "/"))
[System.IO.File]::WriteAllText($cfgDst, $text, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "config written" -ForegroundColor Green

# The instructions file referenced by "instructions" in opencode.jsonc, plus the
# memory plugin's own config. Both are optional: a deployment without them still
# works, it just has no global instructions and memory uses its defaults.
foreach ($extra in @("AGENTS.md", "opencode-mem.jsonc")) {
  $src = Join-Path $root "config\$extra"
  if (-not (Test-Path $src)) {
    Write-Host "skip $extra (absent)" -ForegroundColor DarkGray
    continue
  }
  $dst = Join-Path $ConfigDir $extra
  if (Test-Path $dst) {
    $bak = "$dst.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item $dst $bak
    Write-Host "backup: $bak" -ForegroundColor Yellow
  }
  Copy-Item $src $dst -Force
  Write-Host "wrote $extra" -ForegroundColor Green
}

if (-not $SkipBuild) {
  $plugins = @(
    "opencode-goal-tools",
    "opencode-mcp-connector",
    "opencode-providers-hub",
    "opencode-schema-sanitize",
    "opencode-self-restart",
    "opencode-notify-proxy"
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

# ---------------------------------------------------------------- agent-purge
# The plugin lives in <config>/plugins, which OpenCode scans automatically, so it
# does not need an entry in the plugins array. Its persona library lives outside
# the config tree, at ~/.agent-purge, and the plugin resolves that path at runtime
# (AGENT_PURGE_HOME wins if set).
if (-not $SkipPurge) {
  $purgeSrc = Join-Path $root "purge"
  if (Test-Path $purgeSrc) {
    $plugDst = Join-Path $ConfigDir "plugins"
    New-Item -ItemType Directory -Force $plugDst | Out-Null
    Copy-Item (Join-Path $purgeSrc "agent-purge-v2.ts") (Join-Path $plugDst "agent-purge-v2.ts") -Force
    Write-Host "agent-purge plugin installed" -ForegroundColor Green

    $personaDst = Join-Path $env:USERPROFILE ".agent-purge"
    $personaSrc = Join-Path $purgeSrc "personas"
    if ((Test-Path $personaSrc) -and -not (Test-Path (Join-Path $personaDst "personas\active.md"))) {
      New-Item -ItemType Directory -Force (Join-Path $personaDst "personas") | Out-Null
      Copy-Item (Join-Path $personaSrc "*.md") (Join-Path $personaDst "personas") -Force
      Copy-Item (Join-Path $purgeSrc "state.json") (Join-Path $personaDst "state.json") -Force
      Write-Host "persona library seeded at $personaDst" -ForegroundColor Green
    } else {
      Write-Host "persona library exists, skip seeding" -ForegroundColor DarkGray
    }
  } else {
    Write-Host "skip agent-purge (purge/ missing)"
  }
}

# ------------------------------------------------------------------ retc GUI
# Desktop-only plugin: translates the model's English reasoning into Simplified
# Chinese in a side panel. It needs its npm deps installed because OpenCode loads
# src/index.ts directly and the GUI bundle is referenced by path.
if (-not $SkipRetc) {
  $retcSrc = Join-Path $root "plugins\retc"
  if (Test-Path $retcSrc) {
    $retcDst = Join-Path $ConfigDir "plugins\retc"
    if (Test-Path $retcDst) {
      Write-Host "retc exists, skip" -ForegroundColor DarkGray
    } else {
      New-Item -ItemType Directory -Force $retcDst | Out-Null
      Copy-Item (Join-Path $retcSrc "*") $retcDst -Recurse -Force
      Push-Location $retcDst
      try {
        & cmd /c "npm install --no-audit --no-fund --loglevel=error >nul 2>&1"
        if ($LASTEXITCODE -eq 0) {
          Write-Host "retc installed and deps resolved" -ForegroundColor Green
        } else {
          Write-Host "retc copied, npm install exited $LASTEXITCODE" -ForegroundColor Yellow
        }
      } finally {
        Pop-Location
      }
    }
  } else {
    Write-Host "skip retc (plugins/retc missing)"
  }
}

Write-Host ""
Write-Host "Done. Start with:" -ForegroundColor Green
Write-Host "  $root\opencode\opencode.exe"