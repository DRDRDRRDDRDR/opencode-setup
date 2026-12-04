#Requires -Version 5.1
<#
.SYNOPSIS
  Uninstall OpenCode Desktop and optionally the configuration this bundle deployed.

.DESCRIPTION
  Two separate things can be removed, and they are deliberately not the same
  switch:

    1. The OpenCode Desktop application itself. Removed through its own NSIS
       uninstaller, silently, per-user. This is what "uninstall OpenCode" means
       and it is the default.

    2. The configuration, skills, plugins, persona library and session data
       under %USERPROFILE%. Those are NOT touched by the app uninstaller and are
       NOT removed unless -PurgeData is passed, because they hold the user's own
       work: sessions, memories, persona files, MCP tokens.

  Without -PurgeData the data is left in place and its location is printed, so a
  reinstall picks up where the user left off.

.PARAMETER PurgeData
  Also delete the config and data directories. Prints what it will delete and
  asks for confirmation unless -Force is given.

.PARAMETER Force
  Do not prompt. Only meaningful together with -PurgeData.

.PARAMETER KeepApp
  Only handle data; leave the Desktop application installed.

.PARAMETER WhatIf
  Print what would happen without changing anything.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\uninstall.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 -PurgeData
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [switch]$PurgeData,
  [switch]$Force,
  [switch]$KeepApp
)

$ErrorActionPreference = "Stop"

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "    ok   $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    ..   $Text" -ForegroundColor DarkGray }
function Write-Warn2([string]$Text) { Write-Host "    warn $Text" -ForegroundColor Yellow }

# ------------------------------------------------------------ find the app
function Get-DesktopInstall {
  $results = @()

  # The uninstall registry entry is the authoritative record: it carries both the
  # install location and the exact uninstall command line, including the scope
  # (/currentuser vs /allusers) the app was installed with.
  $roots = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
  )
  foreach ($r in $roots) {
    if (-not (Test-Path $r)) { continue }
    Get-ChildItem $r -ErrorAction SilentlyContinue | ForEach-Object {
      $props = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
      if ($props.DisplayName -like "OpenCode*") {
        $results += [pscustomobject]@{
          DisplayName     = $props.DisplayName
          Version         = $props.DisplayVersion
          InstallLocation = $props.InstallLocation
          UninstallString = $props.UninstallString
          Quiet           = $props.QuietUninstallString
          KeyPath         = $_.PSPath
        }
      }
    }
  }

  # Fall back to the conventional per-user path when the registry entry is gone
  # but the files are still there.
  if ($results.Count -eq 0) {
    $guess = Join-Path $env:LOCALAPPDATA "Programs\ai.opencode.desktop"
    if (Test-Path (Join-Path $guess "OpenCode.exe")) {
      $results += [pscustomobject]@{
        DisplayName     = "OpenCode (no registry entry)"
        Version         = (Get-Item (Join-Path $guess "OpenCode.exe")).VersionInfo.FileVersion
        InstallLocation = $guess
        UninstallString = $null
        Quiet           = $null
        KeyPath         = $null
      }
    }
  }

  return $results
}

# Split a registry command line into executable and arguments. The strings look
# like:  "C:\path\Uninstall OpenCode.exe" /currentuser /S
function Split-CommandLine([string]$CommandLine) {
  if (-not $CommandLine) { return $null }
  $exe = $null
  $rest = $null
  if ($CommandLine.StartsWith('"')) {
    $close = $CommandLine.IndexOf('"', 1)
    if ($close -gt 0) {
      $exe = $CommandLine.Substring(1, $close - 1)
      $rest = $CommandLine.Substring($close + 1).Trim()
    }
  }
  else {
    $space = $CommandLine.IndexOf(' ')
    if ($space -gt 0) {
      $exe = $CommandLine.Substring(0, $space)
      $rest = $CommandLine.Substring($space + 1).Trim()
    }
    else {
      $exe = $CommandLine
      $rest = ""
    }
  }
  return [pscustomobject]@{ Exe = $exe; Args = $rest }
}

# ------------------------------------------------------------ data locations
$dataTargets = @(
  @{ Path = Join-Path $env:USERPROFILE ".config\opencode";        Label = "configuration, skills and plugins" },
  @{ Path = Join-Path $env:USERPROFILE ".local\share\opencode";   Label = "sessions, logs and database" },
  @{ Path = Join-Path $env:USERPROFILE ".local\state\opencode";   Label = "state" },
  @{ Path = Join-Path $env:USERPROFILE ".agent-purge";            Label = "persona library" },
  @{ Path = Join-Path $env:USERPROFILE ".opencode-mem";           Label = "memory database" }
)

Write-Host ""
Write-Host "  opencode-setup uninstaller" -ForegroundColor White
Write-Host ""

# ------------------------------------------------------------ remove the app
if (-not $KeepApp) {
  Write-Step "OpenCode Desktop"
  $installs = @(Get-DesktopInstall)

  if ($installs.Count -eq 0) {
    Write-Note "not installed, nothing to remove"
  }
  else {
    foreach ($app in $installs) {
      Write-Note "$($app.DisplayName) $($app.Version)"

      $cmd = Split-CommandLine $app.Quiet
      if (-not $cmd) { $cmd = Split-CommandLine $app.UninstallString }
      if (-not $cmd) { $cmd = Split-CommandLine $app.UninstallString }
      if (-not $cmd) {
        Write-Warn2 "no uninstall command recorded; remove it from Settings > Apps"
        continue
      }

      if (-not (Test-Path $cmd.Exe)) {
        Write-Warn2 "uninstaller missing: $($cmd.Exe)"
        Write-Note "the app is half-removed; delete $($app.InstallLocation) by hand if it still exists"
        continue
      }

      # The uninstaller is a copy of itself: NSIS deletes the real files by
      # spawning a helper, so it returns before the directory is gone.
      $arguments = @()
      if ($cmd.Args) { $arguments = $cmd.Args -split '\s+' }
      # Make sure silent is requested even when only UninstallString was recorded.
      if ($arguments -notcontains "/S") { $arguments += "/S" }

      if ($PSCmdlet.ShouldProcess($app.DisplayName, "uninstall silently")) {
        Write-Note "running: $($cmd.Exe) $($arguments -join ' ')"
        $p = Start-Process -FilePath $cmd.Exe -ArgumentList $arguments -Wait -PassThru
        if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010) {
          Write-Ok "uninstaller finished (exit $($p.ExitCode))"
        }
        else {
          Write-Warn2 "uninstaller exited $($p.ExitCode)"
        }

        # Give NSIS a moment, then confirm the executable is gone.
        $exePath = Join-Path $app.InstallLocation "OpenCode.exe"
        for ($i = 0; $i -lt 20; $i++) {
          if (-not (Test-Path $exePath)) { break }
          Start-Sleep -Milliseconds 500
        }
        if (Test-Path $exePath) {
          Write-Warn2 "files still present at $($app.InstallLocation)"
          Write-Note "close OpenCode Desktop if it is running, then run this again"
        }
        else {
          Write-Ok "removed from $($app.InstallLocation)"
        }
      }
    }
  }
}
else {
  Write-Step "OpenCode Desktop"
  Write-Note "skipped (-KeepApp)"
}

# ------------------------------------------------------------ remove the data
Write-Step "Configuration and data"
if (-not $PurgeData) {
  Write-Note "kept, so a reinstall keeps your sessions, memories and personas"
  foreach ($t in $dataTargets) {
    if (Test-Path $t.Path) { Write-Host "         $($t.Path)  ($($t.Label))" -ForegroundColor DarkGray }
  }
  Write-Host ""
  Write-Host "  To delete them as well, run with -PurgeData" -ForegroundColor Yellow
}
else {
  $existing = @($dataTargets | Where-Object { Test-Path $_.Path })
  if ($existing.Count -eq 0) {
    Write-Note "nothing to delete"
  }
  else {
    Write-Host "  These will be deleted permanently:" -ForegroundColor Yellow
    foreach ($t in $existing) {
      Write-Host "    $($t.Path)  ($($t.Label))" -ForegroundColor Yellow
    }
    Write-Host ""

    $proceed = $true
    if (-not $Force) {
      $answer = Read-Host "  Type YES to delete them"
      $proceed = ($answer -eq "YES")
    }

    if ($proceed) {
      foreach ($t in $existing) {
        try {
          Remove-Item $t.Path -Recurse -Force -ErrorAction Stop
          Write-Ok "deleted $($t.Path)"
        }
        catch {
          Write-Warn2 "could not delete $($t.Path): $($_.Exception.Message)"
          Write-Note "something may still be holding it open; close OpenCode and retry"
        }
      }
    }
    else {
      Write-Note "cancelled, nothing was deleted"
    }
  }
}

Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host ""
