<#
.SYNOPSIS
  Deploy opencode-setup to this machine.

.DESCRIPTION
  1. Replace <ROOT> / <HOME> / <CONFIG> placeholders in config/opencode.jsonc
  2. Copy config, skills, AGENTS.md and opencode-mem.jsonc into ~/.config/opencode
  3. Run bun install + build for the local plugins (skipped for prebuilt bundles)
  4. Install agent-purge into its auto-discovered plugin dir
  5. Seed the persona library at ~/.agent-purge
  6. Install opencode-mcp-connector, retc GUI and companion GUI plugins
  7. Install OpenCode Desktop silently when the bundle ships its installer

.PARAMETER SkipPurge
  Do not install agent-purge or its persona library.

.PARAMETER SkipRetc
  Do not install the retc reasoning-translator GUI plugin.

.PARAMETER SkipDesktop
  Do not run the bundled OpenCode Desktop installer.

.PARAMETER ReinstallAction
  What to do when an existing Desktop install is detected, without prompting:
    ask     prompt (default, interactive)
    keep    keep the installed copy, do not install
    replace uninstall the old one, then install the bundled version
    over    install over the existing copy without uninstalling

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\setup.ps1
#>
param(
  [switch]$SkipBuild,
  [switch]$SkipPurge,
  [switch]$SkipRetc,
  [switch]$SkipDesktop,
  [ValidateSet("ask", "keep", "replace", "over")]
  [string]$ReinstallAction = "ask",
  [string]$ConfigDir = "$env:USERPROFILE\.config\opencode"
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

# Version comes from the bundle metadata when present, so the Desktop installer
# can tell whether the same version is already on the machine.
$Version = "unknown"
$buildInfoPath = Join-Path $root "BUILD-INFO.json"
if (Test-Path $buildInfoPath) {
  try {
    $info = Get-Content $buildInfoPath -Raw | ConvertFrom-Json
    if ($info.version) { $Version = $info.version }
  }
  catch { }
}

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
  # A corrupted bun cache (a package folder whose package.json says another
  # version) hands the wrong tree to every install and only shows up much later
  # as `Cannot find module`. Repair it before installing anything.
  $cacheCheck = Join-Path $root "scripts\check-bun-cache.mjs"
  if (Test-Path $cacheCheck) {
    Write-Host "checking bun package cache ..." -ForegroundColor Cyan
    & cmd /c "node `"$cacheCheck`" --fix >nul 2>&1"
    if ($LASTEXITCODE -eq 0) {
      Write-Host "  cache ok" -ForegroundColor Green
    }
    else {
      Write-Host "  cache check exited $LASTEXITCODE (continuing)" -ForegroundColor Yellow
    }
  }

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

  # bun install pulls dsh-providers-hub from the registry, which does not carry
  # the local fixes (codearts transient rate limits, the v4.1 sg/1017 merge, and
  # the closed-provider aggregate gate). Re-apply them here as well, so a setup
  # run without a prebuilt bundle still ends up with the patched files.
  $patchScript = Join-Path $root "scripts\patch-dsh-providers-hub.mjs"
  $hubDir = Join-Path $root "plugins\opencode-providers-hub"
  if ((Test-Path $patchScript) -and (Test-Path $hubDir)) {
    Write-Host "patching dsh-providers-hub ..." -ForegroundColor Cyan
    & node $patchScript $hubDir
    if ($LASTEXITCODE -ne 0) {
      Write-Host "  patch exited $LASTEXITCODE" -ForegroundColor Yellow
    } else {
      Write-Host "  patch ok" -ForegroundColor Green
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
# src/index.ts directly and the GUI comes from the Rune gui/plugin.toml tree.
# Existing installs are refreshed in place: older bundles shipped a Vite-built
# dist/gui-experimental.cjs and src/gui/*.tsx, and those stale paths must not be
# left behind after the layout moved to gui/.
if (-not $SkipRetc) {
  $retcSrc = Join-Path $root "plugins\retc"
  if (Test-Path $retcSrc) {
    $retcDst = Join-Path $ConfigDir "plugins\retc"
    New-Item -ItemType Directory -Force $retcDst | Out-Null
    foreach ($stale in @("dist", "vite.config.ts", "src\gui", "src\gui.tsx", "src\env.d.ts")) {
      $stalePath = Join-Path $retcDst $stale
      if (Test-Path $stalePath) {
        Remove-Item $stalePath -Recurse -Force
        Write-Host "retc: removed stale $stale" -ForegroundColor DarkGray
      }
    }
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
  } else {
    Write-Host "skip retc (plugins/retc missing)"
  }
}

# ---------------------------------------------------------------- companions
# Rune GUI-only plugins installed beside the regular plugins in
# <config>/plugins, which OpenCode scans automatically.
$companionsSrc = Join-Path $root "companions"
if (Test-Path $companionsSrc) {
  $plugDst = Join-Path $ConfigDir "plugins"
  New-Item -ItemType Directory -Force $plugDst | Out-Null
  foreach ($companion in Get-ChildItem $companionsSrc -Directory) {
    $companionDst = Join-Path $plugDst $companion.Name
    New-Item -ItemType Directory -Force $companionDst | Out-Null
    Copy-Item (Join-Path $companion.FullName "*") $companionDst -Recurse -Force
    Write-Host "companion installed: $($companion.Name)" -ForegroundColor Green
  }
} else {
  Write-Host "skip companions (companions/ missing)" -ForegroundColor DarkGray
}

# ------------------------------------------------------------- Desktop app
# Only the Desktop app ships. It is an NSIS installer that installs per-user, so
# no elevation is needed.
function Split-CommandLine([string]$CommandLine) {
  if (-not $CommandLine) { return $null }
  if ($CommandLine.StartsWith('"')) {
    $close = $CommandLine.IndexOf('"', 1)
    if ($close -gt 0) {
      return [pscustomobject]@{
        Exe  = $CommandLine.Substring(1, $close - 1)
        Args = $CommandLine.Substring($close + 1).Trim()
      }
    }
  }
  $space = $CommandLine.IndexOf(' ')
  if ($space -gt 0) {
    return [pscustomobject]@{
      Exe  = $CommandLine.Substring(0, $space)
      Args = $CommandLine.Substring($space + 1).Trim()
    }
  }
  return [pscustomobject]@{ Exe = $CommandLine; Args = "" }
}

function Uninstall-OpenCodeDesktop([pscustomobject]$App) {
  $cmdline = if ($App.Quiet) { $App.Quiet } else { $App.Uninstall }
  if (-not $cmdline) {
    Write-Host "  no uninstall command recorded; will install over it" -ForegroundColor Yellow
    return $false
  }
  $cmd = Split-CommandLine $cmdline
  if (-not (Test-Path $cmd.Exe)) {
    Write-Host "  recorded uninstaller not found; will install over it" -ForegroundColor Yellow
    return $false
  }
  $unArgs = @()
  if ($cmd.Args) { $unArgs = $cmd.Args -split '\s+' }
  if ($unArgs -notcontains "/S") { $unArgs += "/S" }

  Write-Host "  uninstalling $($App.Version) ..." -ForegroundColor Cyan
  $p = Start-Process -FilePath $cmd.Exe -ArgumentList $unArgs -Wait -PassThru
  Write-Host "  uninstaller exited $($p.ExitCode)" -ForegroundColor DarkGray
  # NSIS removes its own files from a helper process, so wait for the exe to go.
  $exePath = Join-Path $env:LOCALAPPDATA "Programs\ai.opencode.desktop\OpenCode.exe"
  for ($i = 0; $i -lt 20; $i++) {
    if (-not (Test-Path $exePath)) { break }
    Start-Sleep -Milliseconds 500
  }
  return $true
}

function Get-InstalledDesktop {
  $keys = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
  )
  foreach ($key in $keys) {
    $found = Get-ItemProperty $key -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like "OpenCode*" } |
      Select-Object -First 1
    if ($found) {
      return [pscustomobject]@{
        Name      = $found.DisplayName
        Version   = $found.DisplayVersion
        Quiet     = $found.QuietUninstallString
        Uninstall = $found.UninstallString
      }
    }
  }
  $guessExe = Join-Path $env:LOCALAPPDATA "Programs\ai.opencode.desktop\OpenCode.exe"
  if (Test-Path $guessExe) {
    return [pscustomobject]@{
      Name      = "OpenCode Desktop"
      Version   = (Get-Item $guessExe).VersionInfo.FileVersion
      Quiet     = $null
      Uninstall = $null
    }
  }
  return $null
}

if (-not $SkipDesktop) {
  $desktopSetup = Join-Path $root "opencode\opencode-desktop-setup.exe"
  if (-not (Test-Path $desktopSetup)) {
    Write-Host "no desktop installer in this bundle" -ForegroundColor Yellow
  }
  else {
    # What version is actually inside this bundle, read from the installer's own
    # version resource rather than from BUILD-INFO. A bundle whose metadata says
    # one version but whose installer is another would otherwise compare wrong
    # and skip a needed install.
    $bundleVersion = $Version
    try {
      $iv = (Get-Item $desktopSetup).VersionInfo.FileVersion
      if ($iv) { $bundleVersion = $iv }
    }
    catch { }

    $existing = Get-InstalledDesktop
    $runInstaller = $true

    if ($existing) {
      Write-Host ""
      Write-Host "  Existing OpenCode Desktop detected" -ForegroundColor Yellow
      Write-Host "    installed : $($existing.Version)"
      Write-Host "    bundled   : $bundleVersion"
      Write-Host ""

      $same = ($existing.Version -eq $bundleVersion)
      $action = $ReinstallAction

      if ($action -eq "ask") {
        if ($same) {
          $answer = Read-Host "  Same version already installed. Reinstall it? [y/N]"
          if ($answer -notmatch '^(y|yes)$') {
            $action = "keep"
          }
          else {
            $answer2 = Read-Host "  Uninstall $($existing.Version) first? [Y/n]"
            $action = if ($answer2 -match '^(n|no)$') { "over" } else { "replace" }
          }
        }
        else {
          $answer = Read-Host "  Uninstall $($existing.Version) before installing $bundleVersion? [Y/n]"
          $action = if ($answer -match '^(n|no)$') { "over" } else { "replace" }
        }
      }

      switch ($action) {
        "keep" {
          Write-Host "  keeping the installed copy" -ForegroundColor DarkGray
          $runInstaller = $false
        }
        "replace" {
          Uninstall-OpenCodeDesktop $existing | Out-Null
        }
        "over" {
          Write-Host "  installing over the existing copy" -ForegroundColor DarkGray
        }
      }
    }

    if ($runInstaller) {
      Write-Host "installing OpenCode Desktop $bundleVersion (silent)..." -ForegroundColor Cyan
      # NSIS: /S is silent.
      $p = Start-Process -FilePath $desktopSetup -ArgumentList "/S" -Wait -PassThru
      if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010) {
        Write-Host "OpenCode Desktop installed" -ForegroundColor Green
      }
      else {
        Write-Host "OpenCode Desktop installer exited $($p.ExitCode); run it manually if the app is missing" -ForegroundColor Yellow
      }
    }
  }
}
else {
  Write-Host "Desktop install skipped (-SkipDesktop)" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "Done." -ForegroundColor Green
if (Test-Path (Join-Path $root "opencode\opencode-desktop-setup.exe")) {
  Write-Host "  Start OpenCode Desktop from the Start Menu or the desktop shortcut." -ForegroundColor Green
}