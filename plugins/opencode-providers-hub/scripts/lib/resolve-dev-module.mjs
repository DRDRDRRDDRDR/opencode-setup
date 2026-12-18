// Loads a package that the plugin itself never depends on at runtime.
//
// happy-dom is a devDependency: the Rune embed smoke test uses it to run the
// embed document outside the app. A machine that installed the plugin with
// production dependencies only (or a deployment bundle that ships dist plus
// node_modules without devDeps) does not have it.
//
// Resolution order:
//   1. the plugin's own node_modules (local dev, full install)
//   2. the nearest node_modules up the directory tree (host config dir, repo)
//   3. a pinned version from the registry, into a temp dir, once
//
// Failing that, the caller is told to install it, with the exact command.
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync } from "node:child_process"

const require = createRequire(join(process.cwd(), "noop.js"))

/** Walks up from `start` looking for `<dir>/node_modules/<name>`. */
function searchUp(start, name) {
  let dir = resolve(start)
  for (;;) {
    const candidate = join(dir, "node_modules", name)
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/**
 * Installs `name@version` into a temp directory with bun (npm as a fallback)
 * and returns its path. Only called when the package cannot be found locally.
 */
function installTemporary(name, version) {
  const dir = join(tmpdir(), `opencode-smoke-deps-${name.replace(/[\\/]/g, "-")}-${version}`)
  const target = join(dir, "node_modules", name)
  if (existsSync(target)) return target
  mkdirSync(dir, { recursive: true })

  const bun = spawnSync("bun", ["--version"], { encoding: "utf8" })
  const pm = bun.status === 0 ? ["bun", ["add", `${name}@${version}`, "--cwd", dir]] : ["npm", ["install", `${name}@${version}`, "--prefix", dir, "--no-save"]]

  const run = spawnSync(pm[0], pm[1], { encoding: "utf8", shell: process.platform === "win32" })
  if (run.status !== 0) {
    const hint = process.platform === "win32" ? "bun add -d happy-dom" : "bun add -d happy-dom"
    throw new Error(
      `${name}@${version} is not installed and could not be fetched.\n` +
        `Install it in the plugin directory:\n  ${hint}\n` +
        `or run the smoke test with network access so it can be fetched.\n` +
        (run.stderr || run.stdout || "").trim(),
    )
  }
  return target
}

/**
 * Resolves the package's ESM entry point inside its directory. A bare directory
 * import is not valid ESM, so the `exports`/`main` fields are followed here,
 * with the conventional `lib/index.js` as the fallback.
 */
function entryOf(pkgDir) {
  const manifestPath = join(pkgDir, "package.json")
  if (!existsSync(manifestPath)) return null
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  } catch {
    return null
  }

  const candidates = []
  const root = manifest.exports
  if (typeof root === "string") candidates.push(root)
  else if (root && typeof root === "object") {
    const dot = root["."]
    if (typeof dot === "string") candidates.push(dot)
    else if (dot && typeof dot === "object") {
      for (const key of ["import", "module", "default", "require"]) candidates.push(dot[key])
    }
  }
  if (typeof manifest.module === "string") candidates.push(manifest.module)
  if (typeof manifest.main === "string") candidates.push(manifest.main)
  candidates.push("lib/index.js", "index.js", "dist/index.js")

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue
    const file = join(pkgDir, candidate)
    if (existsSync(file)) return file
  }
  return null
}

/**
 * Returns the resolved module path for `name`, fetching `name@version` into a
 * temp dir when it is missing locally.
 */
export function resolveDevModule(name, version, start = process.cwd()) {
  const local = searchUp(start, name)
  if (local) {
    const entry = entryOf(local)
    if (entry) return entry
  }
  try {
    return require.resolve(name)
  } catch {
    // not installed anywhere visible; fall through
  }
  const fetched = installTemporary(name, version)
  const entry = entryOf(fetched)
  if (!entry) throw new Error(`${name} was fetched to ${fetched} but has no resolvable entry point`)
  return entry
}
