#Requires -Version 5.1
<#
.SYNOPSIS
  One-shot installer for opencode-setup.

.DESCRIPTION
  Two modes, decided automatically:

  A) Run from inside a checkout of this repository
     Installs in place: config, skills, plugin builds, agent-purge, retc,
     portable binary, shortcuts.

  B) Run standalone (e.g. irm https://raw.githubusercontent.com/.../install.ps1 | iex)
     Downloads this repository's source tree into the destination first, then
     behaves like (A).

  Either way the portable opencode.exe is fetched from the GitHub Release asset
  and verified by SHA-256 before use.

.PARAMETER Dest
  Install directory. Defaults to the script's own directory when running inside a
  checkout, otherwise %LOCALAPPDATA%\opencode-setup.
  The directory is pinned in the config file (absolute plugin paths), so do not
  move it afterwards.

.PARAMETER Tag
  Release tag to install the binary from. Default v2.4.3.

.PARAMETER Branch
  Branch the installer downloads its own source tree from when it is not run
  inside a checkout. Default main.

.PARAMETER SkipBuild
  Skip bun install / bun run build for the local plugins.

.PARAMETER ConfigDir
  Target config directory. Default %USERPROFILE%\.config\opencode.
  Changing this lets you keep an existing configuration untouched while you try
  this one out.

.PARAMETER SkipPurge
  Do not install agent-purge or seed the persona library.

.PARAMETER SkipRetc
  Do not install the retc GUI plugin.

.PARAMETER SkipShortcut
  Do not create Desktop / Start Menu shortcuts.

.PARAMETER NoPath
  Do not add the install directory to the user PATH.

.PARAMETER SkipVerify
  Skip SHA-256 verification of the downloaded binary. Not recommended.

.PARAMETER NoBun
  Never install Bun automatically; fail instead if it is missing.

.PARAMETER KeepSource
  Keep the downloaded source tarball and the extracted release archive.

.PARAMETER Uninstall
  Remove shortcuts, the PATH entry and (optionally) the install directory.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Dest D:\opencode -SkipRetc

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  [string]$Dest,
  [string]$Repo = "DRDRDRRDDRDR/opencode-setup",
  [string]$Tag = "v2.4.3",
  [string]$Branch = "main",
  [string]$ConfigDir = "$env:USERPROFILE\.config\opencode",
  [switch]$SkipBuild,
  [switch]$SkipPurge,
  [switch]$SkipRetc,
  [switch]$SkipShortcut,
  [switch]$NoPath,
  [switch]$SkipVerify,
  [switch]$NoBun,
  [switch]$KeepSource,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
# Invoke-WebRequest in 5.1 draws a progress bar per chunk and becomes 5-10x slower.
$ProgressPreference = "SilentlyContinue"
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11
} catch { }

$script:BinName = "opencode.exe"
$script:AssetName = "opencode-portable-2.4.3-win-x64.zip"
$script:AssetSha256 = "8d7aa236a6019465a173a6d0bb073f27fc605146a83fb9c4cc370efb19f55613"

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "    ok   $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    ..   $Text" -ForegroundColor DarkGray }
function Write-Warn2([string]$Text) { Write-Host "    warn $Text" -ForegroundColor Yellow }
function Write-Bad([string]$Text) { Write-Host "    FAIL $Text" -ForegroundColor Red }

# ------------------------------------------------------------------ proxy setup
# Windows PowerShell 5.1 does not read HTTP(S)_PROXY for .NET web requests, and
# curl.exe does. We try a direct connection first and fall back to whatever
# proxy the environment advertises, because either one can be the working path.
$script:Proxies = @()
foreach ($v in @($env:HTTPS_PROXY, $env:HTTP_PROXY, $env:https_proxy, $env:http_proxy)) {
  if (-not $v) { continue }
  if ($v -notmatch '^[a-zA-Z]+://') { $v = "http://$v" }
  foreach ($known in $script:Proxies) { if ($known -eq $v) { $v = $null } }
  if ($v) { $script:Proxies += $v }
}

$script:Curl = Get-Command curl.exe -ErrorAction SilentlyContinue
if (-not $script:Curl) { $script:Curl = Get-Command curl -ErrorAction SilentlyContinue }

# Windows PowerShell 5.1 turns anything a native tool writes to stderr into a
# terminating error under $ErrorActionPreference = "Stop". curl prints a warning
# for a single reset connection and keeps going, so a wrapper is mandatory:
# stderr goes to a temp file, the exit code is returned explicitly.
function Invoke-Exe {
  param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [string[]]$Arguments = @()
  )
  $errFile = Join-Path ([IO.Path]::GetTempPath()) ("oce-" + [Guid]::NewGuid().ToString("N") + ".err")
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $stdout = & $Exe @Arguments 2> $errFile
    $code = $LASTEXITCODE
    $stderr = ""
    if (Test-Path $errFile) { $stderr = (Get-Content $errFile -Raw -ErrorAction SilentlyContinue) }
    return [pscustomobject]@{
      ExitCode = $code
      StdOut   = ($stdout | Out-String).Trim()
      StdErr   = ($stderr | Out-String).Trim()
    }
  }
  finally {
    $ErrorActionPreference = $previous
    Remove-Item $errFile -Force -ErrorAction SilentlyContinue
  }
}

function Test-Complete {
  param([string]$Path, [long]$Bytes)
  if (-not (Test-Path $Path)) { return $false }
  $size = (Get-Item $Path).Length
  if ($size -le 0) { return $false }
  if ($Bytes -gt 0 -and $size -ne $Bytes) { return $false }
  return $true
}

function Invoke-DownloadParallel {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$OutFile,
    [Parameter(Mandatory = $true)][long]$TotalBytes,
    [int]$MaxParts = 8
  )
  if (-not $script:Curl) { return $false }
  if ($TotalBytes -lt 4MB) { return $false }

  $dir = Split-Path -Parent $OutFile
  if (-not $dir) { $dir = "." }
  $stem = [IO.Path]::GetFileNameWithoutExtension($OutFile)

  # The release CDN throttles per connection: one stream measured 11-19 KB/s while
  # several parallel range requests from the same host reached 166 KB/s. Pushing
  # that too far backfires though - a run with 12 simultaneous direct connections
  # was reset by the CDN on most of them - so the default is deliberately modest
  # and each segment backs off to the proxy route on its own when it stalls.
  $targetPart = 16MB
  $count = [int][Math]::Ceiling([double]$TotalBytes / [double]$targetPart)
  if ($count -lt 2) { $count = 2 }
  if ($count -gt $MaxParts) { $count = $MaxParts }
  $partSize = [long][Math]::Ceiling([double]$TotalBytes / [double]$count)

  $segments = @()
  for ($i = 0; $i -lt $count; $i++) {
    $start = [long]($i * $partSize)
    $end = [long][Math]::Min([long]($TotalBytes - 1), [long]($start + $partSize - 1))
    if ($start -gt $end) { continue }
    $segments += [pscustomobject]@{
      Index   = $i
      Start   = $start
      End     = $end
      Want    = [long]($end - $start + 1)
      Path    = Join-Path $dir ("{0}.part{1:D2}" -f $stem, $i)
      OnProxy = $false
      Stalls  = 0
      Done    = $false
    }
  }

  # Downloading through a proxy is only worth switching to per segment; the whole
  # batch should not flip at once or every segment restarts at zero progress.
  $proxy = $null
  if ($script:Proxies.Count -gt 0) { $proxy = $script:Proxies[0] }

  function Add-FileBytes {
    param([string]$Destination, [string]$Source)
    if (-not (Test-Path $Source)) { return 0L }
    $src = [IO.File]::OpenRead($Source)
    $dst = [IO.File]::Open($Destination, [IO.FileMode]::Append, [IO.FileAccess]::Write)
    try {
      $buffer = [byte[]]::new(1MB)
      $written = 0L
      while (($read = $src.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $dst.Write($buffer, 0, $read)
        $written += $read
      }
      return $written
    }
    finally {
      $src.Dispose()
      $dst.Dispose()
    }
  }

  foreach ($s in $segments) {
    Remove-Item $s.Path -Force -ErrorAction SilentlyContinue
    New-Item -ItemType File -Force $s.Path | Out-Null
  }

  try {
    $deadline = (Get-Date).AddMinutes(30)
    $idleRounds = 0
    $round = 0

    while ((Get-Date) -lt $deadline) {
      $pending = @($segments | Where-Object { -not $_.Done })
      if ($pending.Count -eq 0) { break }
      $round++

      $batch = @()
      foreach ($s in $pending) {
        $have = 0L
        if (Test-Path $s.Path) { $have = (Get-Item $s.Path).Length }
        if ($have -ge $s.Want) { $s.Done = $true; continue }

        $scratch = "$($s.Path).recv"
        Remove-Item $scratch -Force -ErrorAction SilentlyContinue
        $errFile = "$($s.Path).err"
        Remove-Item $errFile -Force -ErrorAction SilentlyContinue

        # Only the bytes still missing are requested. -C - cannot be used: it
        # assumes the file holds a prefix of the whole asset, while a segment
        # starts at an arbitrary offset.
        $curlArgs = @(
          "-L", "--fail", "--silent", "--show-error",
          "--http1.1",
          "--connect-timeout", "15",
          "--speed-limit", "20000", "--speed-time", "30",
          "-r", "$($s.Start + $have)-$($s.End)",
          "-o", $scratch
        )
        if ($s.OnProxy -and $proxy) { $curlArgs += @("--proxy", $proxy) }
        else { $curlArgs += @("--noproxy", "*") }
        $curlArgs += $Url

        $proc = Start-Process -FilePath $script:Curl.Source -ArgumentList $curlArgs `
          -NoNewWindow -PassThru -RedirectStandardError $errFile
        $batch += [pscustomobject]@{ Seg = $s; Proc = $proc; Scratch = $scratch; Err = $errFile }
      }

      if ($batch.Count -eq 0) { continue }

      $moved = $false
      $fatal = $null
      foreach ($item in $batch) {
        $item.Proc.WaitForExit()

        $added = 0L
        if (Test-Path $item.Scratch) {
          $added = Add-FileBytes -Destination $item.Seg.Path -Source $item.Scratch
          Remove-Item $item.Scratch -Force -ErrorAction SilentlyContinue
        }

        $len = 0L
        if (Test-Path $item.Seg.Path) { $len = (Get-Item $item.Seg.Path).Length }
        if ($len -gt $item.Seg.Want) { $fatal = "part $($item.Seg.Index) exceeded its range ($len > $($item.Seg.Want))" }
        if ($len -ge $item.Seg.Want) { $item.Seg.Done = $true }

        if ($added -gt 0) {
          $moved = $true
          $item.Seg.Stalls = 0
        }
        else {
          $item.Seg.Stalls++
          # Alternate the route for this segment only; the others keep going.
          if ($proxy -and $item.Seg.Stalls -le 3) { $item.Seg.OnProxy = -not $item.Seg.OnProxy }
        }

        Remove-Item $item.Err -Force -ErrorAction SilentlyContinue
      }
      if ($fatal) { throw $fatal }

      $done = @($segments | Where-Object { $_.Done }).Count
      $haveBytes = 0L
      foreach ($s in $segments) {
        if (Test-Path $s.Path) { $haveBytes += (Get-Item $s.Path).Length }
      }
      Write-Note ("  round {0}: {1}/{2} parts, {3:N1}/{4:N1} MB" -f $round, $done, $segments.Count, ($haveBytes / 1MB), ($TotalBytes / 1MB))

      if ($moved) { $idleRounds = 0 }
      else {
        $idleRounds++
        if ($idleRounds -ge 5) { throw "segments made no progress for 5 rounds" }
        Start-Sleep -Seconds 2
      }
    }

    if (@($segments | Where-Object { -not $_.Done }).Count -gt 0) { throw "segmented download timed out" }

    # Join in order, then confirm the byte count before anything trusts the file.
    if (Test-Path $OutFile) { Remove-Item $OutFile -Force -ErrorAction SilentlyContinue }
    $out = [IO.File]::Create($OutFile)
    try {
      foreach ($s in ($segments | Sort-Object Index)) {
        $in = [IO.File]::OpenRead($s.Path)
        try { $in.CopyTo($out) } finally { $in.Dispose() }
      }
    }
    finally {
      $out.Dispose()
    }

    if (-not (Test-Complete -Path $OutFile -Bytes $TotalBytes)) {
      throw "joined file is $((Get-Item $OutFile).Length) bytes, expected $TotalBytes"
    }
    return $true
  }
  catch {
    Write-Warn2 "segmented download failed ($($_.Exception.Message)); falling back to a single stream"
    if (Test-Path $OutFile) { Remove-Item $OutFile -Force -ErrorAction SilentlyContinue }
    return $false
  }
  finally {
    foreach ($s in $segments) {
      Remove-Item $s.Path -Force -ErrorAction SilentlyContinue
      Remove-Item "$($s.Path).recv" -Force -ErrorAction SilentlyContinue
      Remove-Item "$($s.Path).err" -Force -ErrorAction SilentlyContinue
    }
  }
}

function Invoke-Download {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$OutFile,
    [switch]$ProbeSpeed,
    [long]$ExpectedBytes = 0
  )
  $parent = Split-Path -Parent $OutFile
  if ($parent -and -not (Test-Path $parent)) {
    New-Item -ItemType Directory -Force $parent | Out-Null
  }

  $routes = @([pscustomobject]@{ Name = "direct"; Proxy = $null; Speed = 0 })
  foreach ($p in $script:Proxies) {
    $routes += [pscustomobject]@{ Name = "proxy $p"; Proxy = $p; Speed = 0 }
  }

  # A direct route can be reachable but crawl at kilobytes per second while a
  # proxy is 40x faster. Measure 2 MB through each route and start with the
  # winner; every other route stays as a fallback.
  if ($ProbeSpeed -and $script:Curl -and $routes.Count -gt 1) {
    foreach ($route in $routes) {
      $best = 0
      for ($attempt = 1; $attempt -le 2; $attempt++) {
        $probeArgs = @(
          "-L", "--fail", "--silent", "--show-error",
          "--http1.1",
          "-r", "0-2097151", "--max-time", "25",
          "--connect-timeout", "15",
          "-o", "NUL", "-w", "%{speed_download}"
        )
        if ($route.Proxy) { $probeArgs += @("--proxy", $route.Proxy) }
        else { $probeArgs += @("--noproxy", "*") }
        $probeArgs += $Url
        # A reset connection here is expected and must never abort the installer.
        $probe = Invoke-Exe -Exe $script:Curl.Source -Arguments $probeArgs
        $speed = ($probe.StdOut -split "`r?`n" | Where-Object { $_ } | Select-Object -Last 1)
        if ($speed -match '^\d+(\.\d+)?$') {
          if ([double]$speed -gt $best) { $best = [double]$speed }
        }
      }
      $route.Speed = $best
      Write-Note ("probe {0}: {1:N0} KB/s" -f $route.Name, ($route.Speed / 1KB))
    }
    $routes = $routes | Sort-Object -Property Speed -Descending
  }

  # Large asset with a known size: split it, since the CDN throttles each stream.
  if ($ExpectedBytes -gt 0 -and $script:Curl) {
    $ok = Invoke-DownloadParallel -Url $Url -OutFile $OutFile -TotalBytes $ExpectedBytes
    if ($ok) { return }
  }

  if (Test-Path $OutFile) { Remove-Item $OutFile -Force -ErrorAction SilentlyContinue }

  # Resume-aware transfer. A 126 MB release asset on a consumer proxy routinely
  # drops from 400 KB/s to 10 KB/s or resets mid-stream, so a single curl call is
  # not enough: keep the partial file, abort a stalled transfer, switch route and
  # continue with -C -. Keep going as long as bytes are still arriving; only stop
  # when a handful of consecutive attempts make zero progress.
  $lastError = $null
  $stalls = 0
  $maxStalls = 8
  $maxAttempts = 400
  $attempt = 0
  while ($maxAttempts -gt 0) {
    $maxAttempts--
    $attempt++
    $movedThisRound = $false

    foreach ($route in $routes) {
      $have = 0L
      if (Test-Path $OutFile) { $have = (Get-Item $OutFile).Length }
      if (Test-Complete -Path $OutFile -Bytes $ExpectedBytes) { return }

      if ($ExpectedBytes -gt 0) {
        Write-Note ("attempt {0} via {1} - {2:N1}/{3:N1} MB" -f $attempt, $route.Name, ($have / 1MB), ($ExpectedBytes / 1MB))
      }
      else {
        Write-Note ("attempt {0} via {1} - {2:N1} MB" -f $attempt, $route.Name, ($have / 1MB))
      }

      if ($script:Curl) {
        $parts = @(
          "-L", "--fail", "--silent", "--show-error",
          # This curl build negotiates HTTP/2 over ALPN by default and some
          # proxies/resolvers reset that handshake (curl 35). HTTP/1.1 is both
          # reliable and faster on those routes.
          "--http1.1",
          "--connect-timeout", "20",
          # A connection that drops below 20 KB/s for 30s counts as stalled:
          # abort and resume instead of waiting 40 minutes for 10 KB/s.
          "--speed-limit", "20000", "--speed-time", "30",
          "-C", "-",
          "-o", $OutFile
        )
        if ($route.Proxy) { $parts += @("--proxy", $route.Proxy) }
        else { $parts += @("--noproxy", "*") }
        $parts += $Url
        $run = Invoke-Exe -Exe $script:Curl.Source -Arguments $parts

        $now = 0L
        if (Test-Path $OutFile) { $now = (Get-Item $OutFile).Length }
        if ($now -gt $have) { $movedThisRound = $true }
        if ($now -gt $ExpectedBytes -and $ExpectedBytes -gt 0) {
          throw "downloaded file is larger than expected ($now > $ExpectedBytes)"
        }

        if ($run.ExitCode -eq 0 -and (Test-Complete -Path $OutFile -Bytes $ExpectedBytes)) { return }
        # curl succeeded but the file is not complete yet (a chunked source):
        # keep going without counting it as a failure.
        if ($run.ExitCode -eq 0) { continue }
        $lastError = "curl exit $($run.ExitCode)"
      }
      else {
        try {
          # curl is absent: Invoke-WebRequest has no resume, so restart each time.
          $iwrArgs = @{ Uri = $Url; OutFile = $OutFile; UseBasicParsing = $true; TimeoutSec = 600 }
          if ($route.Proxy) { $iwrArgs.Proxy = $route.Proxy }
          Invoke-WebRequest @iwrArgs
          if (Test-Complete -Path $OutFile -Bytes $ExpectedBytes) { return }
          $lastError = "incomplete file"
        }
        catch {
          $lastError = $_.Exception.Message
        }
      }
    }

    if ($movedThisRound) {
      $stalls = 0
    }
    else {
      $stalls++
      if ($stalls -ge $maxStalls) { break }
      Start-Sleep -Seconds 2
    }
  }

  if (Test-Complete -Path $OutFile -Bytes $ExpectedBytes) { return }
  throw "download failed after $attempt attempts ($lastError): $Url"
}

function Get-Text {
  param([Parameter(Mandatory = $true)][string]$Url)
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("ocs-" + [Guid]::NewGuid().ToString("N") + ".json")
  try {
    Invoke-Download -Url $Url -OutFile $tmp
    return [IO.File]::ReadAllText($tmp)
  }
  finally {
    if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
  }
}

function Get-Sha256 {
  param([Parameter(Mandatory = $true)][string]$Path)
  return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Resolve-ReleaseAsset {
  $api = "https://api.github.com/repos/$Repo/releases/tags/$Tag"
  try {
    $json = Get-Text -Url $api | ConvertFrom-Json
    $asset = $json.assets | Where-Object { $_.name -eq $script:AssetName } | Select-Object -First 1
    if (-not $asset) { $asset = $json.assets | Where-Object { $_.name -like "*win-x64.zip" } | Select-Object -First 1 }
    if ($asset) {
      $digest = $null
      if ($asset.digest -and $asset.digest -match '^sha256:(.+)$') { $digest = $Matches[1].ToLowerInvariant() }
      return [pscustomobject]@{
        Url  = $asset.browser_download_url
        Sha256 = $digest
        Size = [long]$asset.size
      }
    }
  }
  catch {
    Write-Note "release API unavailable ($($_.Exception.Message)); using the predictable asset URL"
  }
  $fallback = "https://github.com/$Repo/releases/download/$Tag/$($script:AssetName)"
  return [pscustomobject]@{ Url = $fallback; Sha256 = $null; Size = 0 }
}

# ------------------------------------------------------------------- uninstall
function Invoke-Uninstall {
  param([string]$Root)
  Write-Step "Uninstall"
  $targets = @(
    (Join-Path ([Environment]::GetFolderPath("Desktop")) "OpenCode.lnk"),
    (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs\OpenCode.lnk")
  )
  foreach ($t in $targets) {
    if (Test-Path $t) { Remove-Item $t -Force; Write-Ok "removed $t" }
  }
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if ($userPath -and $Root -and $userPath.Split(';') -contains $Root) {
    $newPath = ($userPath.Split(';') | Where-Object { $_ -and $_ -ne $Root }) -join ';'
    [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    Write-Ok "removed $Root from user PATH"
  }
  Write-Host ""
  Write-Host "Config and persona data were left untouched:" -ForegroundColor Yellow
  Write-Host "  $ConfigDir"
  Write-Host "  $env:USERPROFILE\.agent-purge"
  if ($Root -and (Test-Path $Root)) {
    Write-Host ""
    Write-Host "Delete the program directory yourself if you no longer need it:" -ForegroundColor Yellow
    Write-Host "  Remove-Item -Recurse -Force `"$Root`""
  }
}

# ============================================================ start of main flow
Write-Host ""
Write-Host "  opencode-setup installer" -ForegroundColor White
Write-Host "  repo: $Repo  tag: $Tag" -ForegroundColor DarkGray
Write-Host ""

if (-not [Environment]::Is64BitOperatingSystem) {
  Write-Bad "a 64-bit Windows installation is required"
  exit 1
}

$insideCheckout = $false
if ($PSScriptRoot) {
  if ((Test-Path (Join-Path $PSScriptRoot "setup.ps1")) -and
      (Test-Path (Join-Path $PSScriptRoot "config\opencode.jsonc"))) {
    $insideCheckout = $true
  }
}

if (-not $Dest) {
  if ($insideCheckout) { $Dest = $PSScriptRoot }
  else { $Dest = Join-Path $env:LOCALAPPDATA "opencode-setup" }
}
$Dest = $Dest.TrimEnd('\')
Write-Host "  install dir: $Dest" -ForegroundColor DarkGray

if ($Uninstall) {
  Invoke-Uninstall -Root $Dest
  Write-Host ""
  exit 0
}

$work = Join-Path ([IO.Path]::GetTempPath()) ("opencode-setup-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force $work | Out-Null

try {
  # ------------------------------------------------------------- source tree
  if ($insideCheckout) {
    $root = $PSScriptRoot
    Write-Step "Source"
    Write-Ok "using local checkout at $root"
    if ($Dest -ne $root) {
      # Install somewhere else: the checkout is used read-only as the template.
      New-Item -ItemType Directory -Force $Dest | Out-Null
      foreach ($item in @("config", "plugins", "purge", "docs", "setup.ps1", "install.ps1", "install.cmd", "README.md", "DEPLOY.md", "THIRD-PARTY.md", ".gitignore")) {
        $src = Join-Path $root $item
        if (Test-Path $src) {
          Copy-Item $src (Join-Path $Dest $item) -Recurse -Force
        }
      }
      $root = $Dest
      Write-Ok "copied payload to $Dest"
    }
  }
  else {
    Write-Step "Source"
    Write-Note "fetching repository tree from GitHub"
    $tar = Join-Path $work "src.tar.gz"
    # main, not the tag: install.ps1 keeps evolving and the tag only marks the
    # binary release it ships.
    $srcUrl = "https://codeload.github.com/$Repo/tar.gz/refs/heads/$Branch"
    Invoke-Download -Url $srcUrl -OutFile $tar -ProbeSpeed
    $sha = Get-Sha256 $tar
    Write-Ok ("downloaded source tarball ({0:N1} MB, sha256 {1})" -f ((Get-Item $tar).Length / 1MB), $sha.Substring(0, 12))

    $tarExe = Join-Path $env:SystemRoot "System32\tar.exe"
    if (-not (Test-Path $tarExe)) { throw "System tar.exe not found (Windows 10 1803+ required)" }

    $unpack = Join-Path $work "unpack"
    New-Item -ItemType Directory -Force $unpack | Out-Null
    $tarRun = Invoke-Exe -Exe $tarExe -Arguments @("-xzf", $tar, "-C", $unpack)
    if ($tarRun.ExitCode -ne 0) { throw "tar extraction failed ($($tarRun.ExitCode)): $($tarRun.StdErr)" }

    $top = Get-ChildItem $unpack -Directory | Select-Object -First 1
    if (-not $top) { throw "source tarball was empty" }
    if (-not (Test-Path (Join-Path $top.FullName "setup.ps1"))) {
      throw "unexpected source layout: setup.ps1 not found in $($top.FullName)"
    }

    New-Item -ItemType Directory -Force $Dest | Out-Null
    Copy-Item (Join-Path $top.FullName "*") $Dest -Recurse -Force
    $root = $Dest
    Write-Ok "source extracted to $Dest"
  }

  # ------------------------------------------------------------- prerequisites
  # A bundle produced by scripts/make-bundle.ps1 ships compiled dist/ and the
  # runtime deps already vendored, so it needs neither Bun nor npm. Detecting
  # that here is what makes the offline zip a plain file copy instead of a build.
  $prebuilt = $false
  $buildInfo = Join-Path $Dest "BUILD-INFO.json"
  if (Test-Path $buildInfo) {
    try {
      $info = Get-Content $buildInfo -Raw | ConvertFrom-Json
      if ($info.requiresBun -eq $false) {
        $prebuilt = $true
        Write-Step "Prebuilt bundle"
        Write-Ok ("version {0}, {1} plugin(s), binary {2}" -f $info.version, $info.pluginCount, $info.binary.source)
        if ($info.binary.isUpstream -eq $false) {
          Write-Warn2 "the bundled binary is not the upstream artifact"
        }
      }
    }
    catch {
      Write-Note "BUILD-INFO.json unreadable ($($_.Exception.Message)), treating as a source tree"
    }
  }

  if ($prebuilt) {
    $SkipBuild = $true
    Write-Note "plugin build skipped: dist and dependencies are already in the bundle"
  }

  Write-Step "Prerequisites"

  $bun = $null
  if (-not $SkipBuild) {
    $bun = Get-Command bun -ErrorAction SilentlyContinue
    if (-not $bun) {
      $bunHome = Join-Path $env:USERPROFILE ".bun\bin\bun.exe"
      if (Test-Path $bunHome) {
        $env:PATH = (Split-Path $bunHome) + ";" + $env:PATH
        $bun = Get-Command bun -ErrorAction SilentlyContinue
      }
    }
  }
  if (-not $bun -and -not $SkipBuild) {
    if ($NoBun) {
      throw "Bun is required for the plugin build - install it from https://bun.sh or pass -SkipBuild"
    }
    Write-Note "Bun missing, bootstrapping from bun.sh"
    $bunScript = Join-Path $work "bun-install.ps1"
    Invoke-Download -Url "https://bun.sh/install.ps1" -OutFile $bunScript -ProbeSpeed
    $bunRun = Invoke-Exe -Exe "powershell" -Arguments @("-NoProfile", "-NoLogo", "-ExecutionPolicy", "Bypass", "-File", $bunScript)
    if ($bunRun.ExitCode -ne 0) { Write-Warn2 "bun bootstrap exited $($bunRun.ExitCode)" }
    $bunHome = Join-Path $env:USERPROFILE ".bun\bin\bun.exe"
    if (Test-Path $bunHome) {
      $env:PATH = (Split-Path $bunHome) + ";" + $env:PATH
      $bun = Get-Command bun -ErrorAction SilentlyContinue
    }
  }
  if ($bun) {
    $bunVersion = Invoke-Exe -Exe $bun.Source -Arguments @("--version")
    Write-Ok "bun $($bunVersion.StdOut)"
  }
  elseif ($SkipBuild) { Write-Ok "no Bun needed (prebuilt or build skipped)" }
  else { throw "Bun installation failed - install it manually from https://bun.sh" }

  if (-not $SkipRetc -and -not $prebuilt) {
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if ($npm) { Write-Ok "npm found for retc dependencies" }
    else {
      Write-Warn2 "npm not found - retc will be skipped"
      $SkipRetc = $true
    }
  }

  # --------------------------------------------------------------- binary
  Write-Step "Portable binary"
  $exeDir = Join-Path $Dest "opencode"
  $exePath = Join-Path $exeDir $script:BinName
  $needExe = $true
  if (Test-Path $exePath) {
    $size = (Get-Item $exePath).Length
    if ($size -gt 200MB) {
      Write-Ok ("already present ({0:N0} MB)" -f ($size / 1MB))
      $needExe = $false
    }
    else {
      Write-Warn2 ("existing file is too small ({0:N0} MB), replacing" -f ($size / 1MB))
    }
  }

  if ($needExe) {
    $release = Resolve-ReleaseAsset
    $expected = if ($release.Sha256) { $release.Sha256 } else { $script:AssetSha256 }
    Write-Note "asset: $($release.Url)"

    $zip = Join-Path $work $script:AssetName
    Invoke-Download -Url $release.Url -OutFile $zip -ProbeSpeed -ExpectedBytes $release.Size
    $got = Get-Sha256 $zip
    Write-Note ("downloaded {0:N1} MB, sha256 {1}" -f ((Get-Item $zip).Length / 1MB), $got)

    if (-not $SkipVerify) {
      if ($got -ne $expected) {
        Write-Bad "sha256 mismatch"
        Write-Host "    expected $expected" -ForegroundColor Red
        Write-Host "    got      $got" -ForegroundColor Red
        throw "the downloaded archive does not match the published checksum"
      }
      Write-Ok "sha256 verified against the published digest"
    }
    else {
      Write-Warn2 "checksum verification skipped on request"
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    New-Item -ItemType Directory -Force $exeDir | Out-Null
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
    try {
      $entry = $archive.Entries | Where-Object { $_.Name -eq $script:BinName } | Select-Object -First 1
      if (-not $entry) { throw "$($script:BinName) not found inside the archive" }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $exePath, $true)
    }
    finally {
      $archive.Dispose()
    }
    $finalSize = (Get-Item $exePath).Length
    if ($finalSize -lt 200MB) { throw "extracted binary is implausibly small ($finalSize bytes)" }
    Write-Ok ("extracted {0:N0} MB to {1}" -f ($finalSize / 1MB), $exePath)
  }

  # --------------------------------------------------------------- config + plugins
  Write-Step "Config, skills and plugins"
  $setupScript = Join-Path $root "setup.ps1"
  if (-not (Test-Path $setupScript)) { throw "setup.ps1 missing at $root" }

  $setupArgs = @(
    "-NoProfile", "-NoLogo", "-ExecutionPolicy", "Bypass", "-File", $setupScript,
    "-ConfigDir", $ConfigDir
  )
  if ($SkipBuild) { $setupArgs += "-SkipBuild" }
  if ($SkipPurge) { $setupArgs += "-SkipPurge" }
  if ($SkipRetc) { $setupArgs += "-SkipRetc" }

  # Call powershell directly with an argument array; going through cmd would
  # require re-quoting every path that contains a space.
  $setupRun = Invoke-Exe -Exe "powershell" -Arguments $setupArgs
  if ($setupRun.StdOut) { Write-Host $setupRun.StdOut }
  if ($setupRun.ExitCode -ne 0) {
    if ($setupRun.StdErr) { Write-Host $setupRun.StdErr -ForegroundColor Red }
    throw "setup.ps1 exited $($setupRun.ExitCode)"
  }
  Write-Ok "setup.ps1 finished"

  # --------------------------------------------------------------- launcher
  Write-Step "Launcher"
  $cmdPath = Join-Path $Dest "opencode.cmd"
  $cmdBody = "@echo off`r`n`"%~dp0opencode\opencode.exe`" %*`r`n"
  [IO.File]::WriteAllText($cmdPath, $cmdBody, (New-Object System.Text.ASCIIEncoding))
  Write-Ok "wrote $cmdPath"

  $readmePath = Join-Path $Dest "LAUNCH.txt"
  $launchText = @"
opencode-setup

Start:      opencode.cmd
Binary:     opencode\opencode.exe
Config:     $ConfigDir\opencode.jsonc
Personas:   $env:USERPROFILE\.agent-purge

The install directory is pinned inside the config file. Do not move it.
To install somewhere else, rerun install.ps1 with -Dest <path>.
"@
  [IO.File]::WriteAllText($readmePath, $launchText, (New-Object System.Text.UTF8Encoding($false)))

  # --------------------------------------------------------------- shortcuts
  if (-not $SkipShortcut) {
    Write-Step "Shortcuts"
    $shell = New-Object -ComObject WScript.Shell
    $targets = @(
      @{ Path = (Join-Path ([Environment]::GetFolderPath("Desktop")) "OpenCode.lnk"); Label = "Desktop" },
      @{ Path = (Join-Path (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs") "OpenCode.lnk"); Label = "Start Menu" }
    )
    foreach ($t in $targets) {
      try {
        $parent = Split-Path -Parent $t.Path
        if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force $parent | Out-Null }
        $lnk = $shell.CreateShortcut($t.Path)
        $lnk.TargetPath = $exePath
        $lnk.WorkingDirectory = $exeDir
        $lnk.IconLocation = "$exePath,0"
        $lnk.Description = "OpenCode portable (opencode-setup)"
        $lnk.Save()
        Write-Ok "$($t.Label): $($t.Path)"
      }
      catch {
        Write-Warn2 "$($t.Label) shortcut failed: $($_.Exception.Message)"
      }
    }
  }

  # --------------------------------------------------------------- PATH
  if (-not $NoPath) {
    Write-Step "PATH"
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $userPath) { $userPath = "" }
    $entries = $userPath.Split(';') | Where-Object { $_ }
    if ($entries -contains $Dest) {
      Write-Ok "already on the user PATH"
    }
    else {
      $newPath = (($entries + $Dest) -join ';')
      [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
      $env:PATH = $env:PATH + ";" + $Dest
      Write-Ok "added to the user PATH (new terminals only)"
    }
  }

  # --------------------------------------------------------------- summary
  Write-Host ""
  Write-Host "  Installed" -ForegroundColor Green
  Write-Host "  ---------" -ForegroundColor Green
  Write-Host "  start:   `"$cmdPath`""
  Write-Host "  binary:  $exePath"
  Write-Host "  config:  $ConfigDir\opencode.jsonc"
  Write-Host ""
  if (-not $SkipRetc -and -not (Test-Path (Join-Path $ConfigDir "plugins\retc\node_modules"))) {
    Write-Host "  retc dependencies are missing: run npm install in" -ForegroundColor Yellow
    Write-Host "  $ConfigDir\plugins\retc" -ForegroundColor Yellow
    Write-Host ""
  }
  Write-Host "  First run: open the config and connect a model provider," -ForegroundColor Yellow
  Write-Host "  or use /connect inside OpenCode." -ForegroundColor Yellow
  Write-Host ""
}
finally {
  if (-not $KeepSource) {
    # The extracted tree lives in %TEMP%; the binary has already been copied out.
    if ($work -and (Test-Path $work)) {
      Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  else {
    Write-Host "  temp kept at: $work" -ForegroundColor DarkGray
  }
}
