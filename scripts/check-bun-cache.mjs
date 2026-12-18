#!/usr/bin/env node
/**
 * Detects and repairs corrupted entries in bun's package cache.
 *
 * Background: bun names each extracted package folder
 * `<name>@<version>@@@1` and treats the folder name as the identity. When a
 * cache publish races (two installs sharing one cache directory on Windows,
 * bun #28062 / #33979) the wrong package tree can land under a name, or a
 * package's files can be replaced by another version's while the folder keeps
 * its old name. bun then hands that tree to every later install, which shows up
 * far away as `Cannot find module ...`, `_lruCache is not a constructor`, or a
 * build that used to pass failing on a clean checkout.
 *
 * The signature is exact and cheap: the `package.json` inside a folder named
 * `x@1.2.3@@@1` must say version 1.2.3. Anything else is corrupt. Scoped
 * packages live one level deeper (`@scope/name@1.2.3@@@1`).
 *
 * Deleting a corrupt folder is enough: the next `bun install` re-extracts the
 * package from the registry or the tarball cache.
 *
 * Usage:
 *   node scripts/check-bun-cache.mjs             # report only, exit 1 when corrupt
 *   node scripts/check-bun-cache.mjs --fix       # delete corrupt folders
 *   node scripts/check-bun-cache.mjs --fix --json
 *   node scripts/check-bun-cache.mjs --dir <path>
 *
 * Exit codes: 0 clean (or repaired), 1 corruption found without --fix,
 * 2 the cache directory could not be read.
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

const args = process.argv.slice(2)
const fix = args.includes("--fix")
const asJson = args.includes("--json")
const dirFlag = args.indexOf("--dir")
const explicitDir = dirFlag >= 0 ? args[dirFlag + 1] : undefined

function bunCacheDir() {
  if (process.env.BUN_INSTALL_CACHE_DIR) return process.env.BUN_INSTALL_CACHE_DIR
  const reported = spawnSync(process.platform === "win32" ? "bun.exe" : "bun", ["pm", "cache"], {
    encoding: "utf8",
  })
  if (reported.status === 0) {
    const dir = (reported.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop()
    if (dir) return dir
  }
  return join(homedir(), ".bun", "install", "cache")
}

const cacheDir = explicitDir || bunCacheDir()

// A machine that never ran `bun install` has no cache yet. That is a clean
// state, not an error: CI runners start exactly like this, and failing there
// would block the first build for a problem that cannot exist yet.
const cacheExists = existsSync(cacheDir)
if (!cacheExists && explicitDir) {
  console.error(`bun cache directory not found: ${cacheDir}`)
  process.exit(2)
}

/** Splits `name@version@@@n` into its parts; null when the name does not match. */
function parseEntry(folder) {
  const match = /^(.*)@([^@]+)@@@\d+$/.exec(folder)
  if (!match) return null
  return { name: match[1], version: match[2] }
}

/** Reads the version an extracted package reports, or null when unreadable. */
function readVersion(folderPath) {
  const manifest = join(folderPath, "package.json")
  if (!existsSync(manifest)) return { version: null, reason: "package.json missing" }
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8"))
    if (typeof parsed.version !== "string") return { version: null, reason: "package.json has no version" }
    return { version: parsed.version, reason: null }
  } catch (error) {
    return { version: null, reason: `package.json unreadable: ${error instanceof Error ? error.message : String(error)}` }
  }
}

const corrupt = []
const counts = { folders: 0, packages: 0 }

function inspect(parent, folder, display) {
  const parsed = parseEntry(folder)
  if (!parsed) return
  const path = join(parent, folder)
  let isDir = false
  try {
    isDir = statSync(path).isDirectory()
  } catch {
    return
  }
  if (!isDir) return
  counts.packages += 1
  const { version, reason } = readVersion(path)
  if (version === parsed.version) return
  corrupt.push({
    path,
    display,
    expected: parsed.version,
    found: version ?? reason ?? "unknown",
    kind: version === null ? "unreadable" : "version-mismatch",
  })
}

if (cacheExists) {
  for (const entry of readdirSync(cacheDir)) {
    const path = join(cacheDir, entry)
    let isDir = false
    try {
      isDir = statSync(path).isDirectory()
    } catch {
      continue
    }
    if (!isDir) continue
    counts.folders += 1

    if (entry.startsWith("@") && !entry.includes("@@@")) {
      // A scope folder: its children are `<name>@<version>@@@1`.
      for (const child of readdirSync(path)) inspect(path, child, `${entry}/${child}`)
      continue
    }
    inspect(cacheDir, entry, entry)
  }
}

if (fix) {
  for (const item of corrupt) {
    try {
      rmSync(item.path, { recursive: true, force: true })
      item.repaired = true
    } catch (error) {
      item.repaired = false
      item.error = error instanceof Error ? error.message : String(error)
    }
  }
}

if (asJson) {
  console.log(JSON.stringify({ cacheDir, exists: cacheExists, scanned: counts, corrupt, fixed: fix }, null, 2))
} else {
  const label = fix ? "repaired" : "corrupt"
  if (!cacheExists) {
    console.log(`bun cache empty: ${cacheDir} does not exist yet`)
  } else if (corrupt.length === 0) {
    console.log(`bun cache OK: ${counts.packages} packages under ${cacheDir}`)
  } else {
    console.log(`${corrupt.length} ${label} cache entries under ${cacheDir}`)
    for (const item of corrupt) {
      const state = fix ? (item.repaired ? "deleted" : `delete failed: ${item.error}`) : "left in place"
      console.log(`  ${item.display}: expected ${item.expected}, found ${item.found} (${state})`)
    }
    if (fix) console.log("Run `bun install` in each project to re-extract the deleted packages.")
  }
}

const failed = corrupt.filter((item) => fix && item.repaired === false)
if (failed.length > 0) process.exit(2)
// `--json` is for machines: it reports and exits 0. Corruption only fails the
// exit code in the human report mode, where it means "not fixed yet".
if (corrupt.length > 0 && !fix && !asJson) process.exit(1)
process.exit(0)
