#Requires -Version 5.1
<#
.SYNOPSIS
  Produce a fully self-contained offline bundle of opencode-setup.

.DESCRIPTION
  The bundle is what CI publishes: everything a user needs in one zip, with the
  plugins already compiled and their dependencies vendored, so the receiving
  machine needs no Bun, no network access to build, and no build step at all.

  Contents:
    opencode/opencode.exe            verified portable binary
    config/opencode.jsonc            template with <ROOT>/<HOME>/<CONFIG> placeholders
    config/skills/                   the skill library
    plugins/*                        sources plus compiled dist plus node_modules
    purge/                           agent-purge plugin and persona library
    setup.ps1, install.ps1, ...      the installers themselves
    BUILD-INFO.json                  provenance: versions, sizes, hashes

  The binary is taken from the official upstream release by default and its
  SHA-256 is checked against the digest the GitHub API reports. Pass
  -BinaryPath to use a different build (for example a locally patched one) and
  the bundle records that it is not the upstream artifact.

.PARAMETER OutDir
  Where to write the bundle. Defaults to <repo>/dist-bundle.

.PARAMETER Version
  Version string for the file name and BUILD-INFO. Default: read from
  -Tag (v2.4.3 -> 2.4.3), else "dev".

.PARAMETER Tag
  Upstream OpenCode release tag to pull the binary from. Default v2.4.3.

.PARAMETER BinaryPath
  Use this opencode.exe instead of downloading. Skips the upstream download but
  still records the hash.

.PARAMETER SkipBuild
  Do not run the plugin build (use when dist is already correct).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\make-bundle.ps1 -Version 2.4.3
#>
[CmdletBinding()]
param(
  [string]$Root,
  [string]$OutDir,
  [string]$Version,
  [string]$Tag = "v2.4.3",
  [string]$BinaryPath,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

if (-not $Root) {
  if ($PSScriptRoot) { $Root = Split-Path -Parent $PSScriptRoot }
  else { $Root = (Get-Location).Path }
}
$Root = $Root.TrimEnd('\')

if (-not $OutDir) { $OutDir = Join-Path $Root "dist-bundle" }
if (-not $Version) {
  if ($Tag -match '^v?(.+)$') { $Version = $Matches[1] } else { $Version = "dev" }
}

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "    ok   $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    ..   $Text" -ForegroundColor DarkGray }
function Write-Warn2([string]$Text) { Write-Host "    warn $Text" -ForegroundColor Yellow }

function Invoke-Child {
  param([string]$Command)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & cmd /c "$Command 2>&1"
    return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = ($output | Out-String).Trim() }
  }
  finally { $ErrorActionPreference = $previous }
}

function Get-Sha256([string]$Path) {
  return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

# ---------------------------------------------------------------- sanity
if (-not (Test-Path (Join-Path $Root "setup.ps1"))) {
  throw "setup.ps1 not found under $Root - is this the repository root?"
}

Write-Host ""
Write-Host "  building opencode-setup bundle $Version" -ForegroundColor White
Write-Host "  root: $Root" -ForegroundColor DarkGray
Write-Host ""

# ---------------------------------------------------------------- plugins
if (-not $SkipBuild) {
  Write-Step "Plugins"
  $buildScript = Join-Path $Root "scripts\build-plugins.ps1"
  if (-not (Test-Path $buildScript)) { throw "scripts\build-plugins.ps1 missing" }
  & powershell -NoProfile -NoLogo -ExecutionPolicy Bypass -File $buildScript -Root $Root -RequireDist
  if ($LASTEXITCODE -ne 0) { throw "plugin build failed ($LASTEXITCODE)" }
}

# Every plugin that ships must have its entry point present before it is packed.
Write-Step "Entry points"
$missing = @()
foreach ($dir in (Get-ChildItem (Join-Path $Root "plugins") -Directory)) {
  $pkgFile = Join-Path $dir.FullName "package.json"
  if (-not (Test-Path $pkgFile)) { continue }
  $pkg = Get-Content $pkgFile -Raw | ConvertFrom-Json
  $entry = $pkg.main
  if (-not $entry -and $pkg.exports -is [string]) { $entry = $pkg.exports }
  if ($entry -is [string]) {
    $p = Join-Path $dir.FullName ($entry -replace '^\./', '')
    if (-not (Test-Path $p)) { $missing += "$($dir.Name): $entry" }
  }
}
if ($missing.Count -gt 0) {
  $missing | ForEach-Object { Write-Warn2 $_ }
  throw "bundle would be broken: $($missing.Count) entry point(s) missing"
}
Write-Ok "all plugin entry points present"

# ---------------------------------------------------------------- binary
Write-Step "Portable binary"
$stage = Join-Path $OutDir "opencode-setup-$Version-win-x64"
if (Test-Path $OutDir) { Remove-Item $OutDir -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $stage "opencode") | Out-Null

$exeDst = Join-Path $stage "opencode\opencode.exe"
$binarySource = "unknown"
$expectedSha = $null
$declaredSize = 0L

if ($BinaryPath) {
  if (-not (Test-Path $BinaryPath)) { throw "BinaryPath not found: $BinaryPath" }
  Copy-Item $BinaryPath $exeDst -Force
  $binarySource = "local:$BinaryPath"
  Write-Note "using provided binary"
}
else {
  # Official artifact. Its zip contains a single opencode.exe.
  $assetName = "opencode-windows-x64.zip"
  $url = "https://github.com/anomalyco/opencode/releases/download/$Tag/$assetName"
  $zip = Join-Path ([IO.Path]::GetTempPath()) "$assetName.$Version.zip"

  Write-Note "downloading $assetName ($Tag)"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  $ok = $false
  if ($curl) {
    $run = Invoke-Child "`"$($curl.Source)`" -L --fail --silent --show-error --http1.1 --retry 3 --retry-all-errors --connect-timeout 20 -o `"$zip`" `"$url`""
    $ok = ($run.ExitCode -eq 0 -and (Test-Path $zip) -and (Get-Item $zip).Length -gt 100MB)
  }
  if (-not $ok) {
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing -TimeoutSec 900
  }

  # Ask the API for the published digest. This is the digest of the zip, so it is
  # compared against the zip before extraction, not against the exe inside it:
  # extracting rewrites the file and the exe has its own hash.
  try {
    $api = "https://api.github.com/repos/anomalyco/opencode/releases/tags/$Tag"
    $rel = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'opencode-setup' } -TimeoutSec 60
    $asset = $rel.assets | Where-Object { $_.name -eq $assetName } | Select-Object -First 1
    if ($asset -and $asset.digest -match '^sha256:(.+)$') { $expectedSha = $Matches[1] }
  }
  catch {
    Write-Warn2 "could not read the published digest: $($_.Exception.Message)"
  }

  if ($expectedSha) {
    $zipSha = Get-Sha256 $zip
    if ($zipSha -ne $expectedSha) {
      throw "download sha256 mismatch: got $zipSha, release says $expectedSha"
    }
    Write-Ok "zip sha256 verified against the published digest"
  }
  else {
    Write-Warn2 "no published digest available; the extracted binary size is the only check"
  }

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $entry = $archive.Entries | Where-Object { $_.Name -eq 'opencode.exe' } | Select-Object -First 1
    if (-not $entry) { throw "opencode.exe not found inside $assetName" }
    # The central directory carries the uncompressed size and CRC; both catch a
    # truncated download that still happened to unzip.
    $declaredSize = $entry.Length
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $exeDst, $true)
  }
  finally { $archive.Dispose() }
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
  $binarySource = "upstream:anomalyco/opencode@$Tag"
  Write-Ok "extracted from the official release"
}

$exeSize = (Get-Item $exeDst).Length
if ($exeSize -lt 200MB) { throw "extracted binary is implausibly small ($exeSize bytes)" }
if ($declaredSize -and $exeSize -ne $declaredSize) {
  throw "extracted size $exeSize does not match the archive entry size $declaredSize"
}
$exeSha = Get-Sha256 $exeDst
Write-Ok ("{0:N0} MB  sha256 {1}" -f ($exeSize / 1MB), $exeSha.Substring(0, 16))

# ---------------------------------------------------------------- copy tree
Write-Step "Assembling bundle"
# Runtime deps that genuinely have to ship: whatever the host binary does NOT
# provide. Verified by scanning opencode.exe: "@opencode/plugin" and "effect"
# appear thousands of times (host-bundled), while "@deepseek-ai/*" and
# "dsh-providers-hub" appear zero times. A full bun install puts ~1.1 GB of
# host-provided packages into plugin node_modules for no runtime benefit - it
# exists so the build and typecheck resolve imports, not so the plugin can load.
#
# A fixed allow-list is not enough: dsh-credentials-local pulls chokidar, which
# is neither host-provided nor named anywhere in this repository. So the roots
# below are expanded through each package's own dependency graph.
$runtimeRoots = @(
  "@deepseek-ai/cordis",
  "@deepseek-ai/cosmokit",
  "@deepseek-ai/dsh-attachment-local",
  "@deepseek-ai/dsh-commands",
  "@deepseek-ai/dsh-credentials",
  "@deepseek-ai/dsh-credentials-local",
  "@deepseek-ai/dsh-llm",
  "@deepseek-ai/schemastery",
  "dsh-providers-hub",
  "luma-mcp",
  "sharp",
  "react",
  "react-dom",
  # opencode-notify-proxy uses undici's fetch + ProxyAgent for the per-request
  # relay proxy. The host does not expose undici as a module, so it ships.
  "undici"
)

# Packages the host binary already contains. Even if something in the graph asks
# for them, shipping a second copy only risks two versions disagreeing.
$hostProvided = @(
  "@opencode/plugin", "@opencode/ai", "@opencode/client", "@opencode/protocol",
  "@opencode/schema", "@opencode/util", "@opencode/theme",
  "effect", "@effect/platform", "typescript", "electron", "vite",
  "@types/node", "@types/react", "@types/react-dom", "@types/bun",
  # The vendored Jet Hub client bundle references this GUI package, which only
  # exists inside the desktop app. It is not in the repository's node_modules and
  # the server-side plugin never loads it, so it is host-supplied.
  "@deepseek-ai/dsh-client-ui-primitives"
)

# Resolve the transitive closure of the roots inside one node_modules tree.
function Resolve-RuntimeClosure {
  param([string]$NodeModules)

  $closure = New-Object System.Collections.Generic.List[string]
  $seen = @{}
  $queue = New-Object System.Collections.Queue
  foreach ($r in $runtimeRoots) { $queue.Enqueue($r) }

  while ($queue.Count -gt 0) {
    $name = $queue.Dequeue()
    if ($seen.ContainsKey($name)) { continue }
    $seen[$name] = $true
    if ($hostProvided -contains $name) { continue }

    $pkgDir = Join-Path $NodeModules $name
    if (-not (Test-Path $pkgDir)) { continue }
    $closure.Add($name)

    $pkgJson = Join-Path $pkgDir "package.json"
    if (-not (Test-Path $pkgJson)) { continue }
    try { $pkg = Get-Content $pkgJson -Raw | ConvertFrom-Json } catch { continue }

    # peerDependencies matter here. dsh-credentials-local declares
    # @deepseek-ai/dsh-atomic-write as a peer, not a dependency, so walking only
    # "dependencies" produced a bundle that failed at load with
    # "Cannot find package '@deepseek-ai/dsh-atomic-write'". Peers are installed
    # into the same node_modules by bun, so they must be followed too.
    foreach ($field in @("dependencies", "optionalDependencies", "peerDependencies")) {
      $deps = $pkg.$field
      if (-not $deps) { continue }
      foreach ($prop in $deps.PSObject.Properties) { $queue.Enqueue($prop.Name) }
    }

    # sharp loads its native binary through a scoped optional dependency whose
    # name is platform-specific (@img/sharp-win32-x64). Those are real files that
    # must travel with the bundle, so pick up the @img scope wholesale.
    if ($name -eq "sharp") {
      $imgScope = Join-Path $NodeModules "@img"
      if (Test-Path $imgScope) {
        Get-ChildItem $imgScope -Directory | ForEach-Object { $queue.Enqueue("@img/$($_.Name)") }
      }
    }
  }

  return $closure
}

$items = @(
  "config", "purge", "docs", "scripts",
  "setup.ps1", "install.ps1", "install.cmd",
  "README.md", "DEPLOY.md", "THIRD-PARTY.md"
)
foreach ($item in $items) {
  $src = Join-Path $Root $item
  if (-not (Test-Path $src)) { Write-Note "skip $item (absent)"; continue }
  Copy-Item $src (Join-Path $stage $item) -Recurse -Force
  Write-Ok $item
}

# Plugins are copied selectively. Copying the whole tree first and pruning after
# means moving ~1.5 GB of node_modules that is then deleted, so node_modules is
# excluded at the source and only the allow-listed packages are pulled in.
Write-Step "Plugins"
$pluginsStage = Join-Path $stage "plugins"
New-Item -ItemType Directory -Force $pluginsStage | Out-Null

foreach ($pluginDir in (Get-ChildItem (Join-Path $Root "plugins") -Directory | Sort-Object Name)) {
  $target = Join-Path $pluginsStage $pluginDir.Name
  New-Item -ItemType Directory -Force $target | Out-Null

  # Everything except node_modules, .git and build caches.
  Get-ChildItem $pluginDir.FullName -Force | Where-Object {
    $_.Name -notin @("node_modules", ".git", ".github", "bun.lockb", "tsconfig.tsbuildinfo")
  } | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $target $_.Name) -Recurse -Force
  }

  $srcNm = Join-Path $pluginDir.FullName "node_modules"
  if (-not (Test-Path $srcNm)) {
    Write-Note "$($pluginDir.Name): no node_modules (host resolves imports)"
    continue
  }

  # Expand the roots through the real dependency graph, then copy exactly that.
  $closure = Resolve-RuntimeClosure -NodeModules $srcNm
  $keptNames = @()
  $keptMb = 0.0
  foreach ($name in $closure) {
    $srcPkg = Join-Path $srcNm $name
    if (-not (Test-Path $srcPkg)) { continue }
    $dstPkg = Join-Path (Join-Path $target "node_modules") $name
    $dstParent = Split-Path -Parent $dstPkg
    New-Item -ItemType Directory -Force $dstParent | Out-Null
    Copy-Item $srcPkg $dstPkg -Recurse -Force
    $keptNames += $name
    $keptMb += [math]::Round(((Get-ChildItem $srcPkg -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB), 1)
  }

  if ($keptNames.Count -eq 0) {
    Write-Note "$($pluginDir.Name): node_modules omitted (host provides everything)"
  }
  else {
    Write-Ok ("{0}: {1} package(s), {2} MB" -f $pluginDir.Name, $keptNames.Count, [math]::Round($keptMb, 1))
    $keptNames | Sort-Object | ForEach-Object { Write-Note "    $_" }
  }
}

Write-Step "Sanity"
$stageMb = [math]::Round(((Get-ChildItem $stage -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Ok "staged size: $stageMb MB"

# A package.json walk can miss an implicit import, and the only other place that
# failure shows up is a user's log at load time. Scan the shipped JavaScript for
# bare specifiers that do not resolve inside the bundle and fail the build here.
Write-Step "Dependency closure check"
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Warn2 "node not found, skipping the import scan"
}
else {
  $scanner = Join-Path $Root "scripts\scan-imports.cjs"
  if (-not (Test-Path $scanner)) {
    Write-Warn2 "scripts\scan-imports.cjs missing, skipping the import scan"
  }
  else {
    $failures = @()
    foreach ($pluginDir in (Get-ChildItem $pluginsStage -Directory)) {
      $nm = Join-Path $pluginDir.FullName "node_modules"
      if (-not (Test-Path $nm)) { continue }
      $scan = Invoke-Child "node `"$scanner`" `"$($pluginDir.FullName)`""
      if ($scan.ExitCode -ne 0) {
        $failures += $pluginDir.Name
        Write-Warn2 "$($pluginDir.Name): unresolved imports"
        $scan.Output -split "`r?`n" | Where-Object { $_ -match '^\s{2}\S' } | Select-Object -First 15 | ForEach-Object {
          Write-Host "        $_" -ForegroundColor DarkYellow
        }
      }
      else {
        Write-Ok "$($pluginDir.Name): imports resolve"
      }
    }
    if ($failures.Count -gt 0) {
      throw "bundle would be broken: unresolved imports in $($failures -join ', ')"
    }
  }
}

# ---------------------------------------------------------------- provenance
$pluginInfo = @()
foreach ($dir in (Get-ChildItem (Join-Path $stage "plugins") -Directory)) {
  $pkgFile = Join-Path $dir.FullName "package.json"
  if (-not (Test-Path $pkgFile)) { continue }
  $pkg = Get-Content $pkgFile -Raw | ConvertFrom-Json
  $hasDist = Test-Path (Join-Path $dir.FullName "dist")
  $pluginInfo += [ordered]@{
    name    = $pkg.name
    version = $pkg.version
    main    = $pkg.main
    built   = $hasDist
  }
}

$builder = @{
  schemaVersion  = 1
  name           = "opencode-setup"
  version        = $Version
  builtAt        = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  binary         = @{
    source   = $binarySource
    upstream = "https://github.com/anomalyco/opencode"
    tag      = $Tag
    size     = $exeSize
    sha256   = $exeSha
    # recorded so a consumer can tell an official build from a patched one
    isUpstream = ($binarySource -like "upstream:*")
  }
  plugins        = $pluginInfo
  pluginCount    = $pluginInfo.Count
  bundledDeps    = $true
  requiresBun    = $false
  coords         = @{
    runner = "$env:ImageOS $env:RUNNER_OS".Trim()
    commit = $env:GITHUB_SHA
    run    = "$env:GITHUB_REPOSITORY#$env:GITHUB_RUN_ID"
  }
}

$infoJson = $builder | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText((Join-Path $stage "BUILD-INFO.json"), $infoJson, (New-Object Text.UTF8Encoding($false)))

# A machine-readable checksum list the installer can verify against later.
$hashes = @()
Get-ChildItem $stage -Recurse -File | Where-Object { $_.Name -notin @("SHA256SUMS.txt") } | ForEach-Object {
  $rel = $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
  $hashes += ("{0}  {1}" -f (Get-Sha256 $_.FullName), $rel)
}
[IO.File]::WriteAllText((Join-Path $stage "SHA256SUMS.txt"), (($hashes -join "`n") + "`n"), (New-Object Text.ASCIIEncoding))
Write-Ok "$($hashes.Count) files hashed"

# ---------------------------------------------------------------- zip
Write-Step "Packaging"
$zipOut = Join-Path $OutDir "opencode-setup-$Version-win-x64.zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipOut, [System.IO.Compression.CompressionLevel]::Optimal, $true)
$zipSize = (Get-Item $zipOut).Length
$zipSha = Get-Sha256 $zipOut

Write-Host ""
Write-Host "  Bundle ready" -ForegroundColor Green
Write-Host "  ------------" -ForegroundColor Green
Write-Host ("  file:    {0}" -f $zipOut)
Write-Host ("  size:    {0:N1} MB" -f ($zipSize / 1MB))
Write-Host ("  sha256:  {0}" -f $zipSha)
Write-Host ("  binary:  {0}" -f $binarySource)
Write-Host ("  plugins: {0}" -f $pluginInfo.Count)
Write-Host ""

# Emit for CI step outputs.
if ($env:GITHUB_OUTPUT) {
  Add-Content -Path $env:GITHUB_OUTPUT -Value "zip=$zipOut"
  Add-Content -Path $env:GITHUB_OUTPUT -Value "sha256=$zipSha"
  Add-Content -Path $env:GITHUB_OUTPUT -Value "size=$zipSize"
  Add-Content -Path $env:GITHUB_OUTPUT -Value "version=$Version"
}
