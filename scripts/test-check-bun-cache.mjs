// Regression test for scripts/check-bun-cache.mjs.
//
// The script's whole value is the exact rule it enforces: a folder named
// `x@1.2.3@@@1` must hold a package whose package.json says 1.2.3. A test that
// only exercises a healthy cache would pass with the check removed, so this
// builds a fake cache with one corrupt entry of each shape (plain package,
// scoped package, missing manifest) next to healthy neighbours, and asserts the
// script reports exactly the corrupt ones and deletes only those.
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"

const script = resolve(import.meta.dirname, "..", "scripts", "check-bun-cache.mjs")
const cache = mkdtempSync(join(tmpdir(), "bun-cache-test-"))

const pkg = (path, manifest) => {
  const dir = join(cache, path)
  mkdirSync(dir, { recursive: true })
  if (manifest) writeFileSync(join(dir, "package.json"), JSON.stringify(manifest))
}

// healthy neighbours that must survive
pkg("lru-cache@11.5.4@@@1", { name: "lru-cache", version: "11.5.4" })
pkg("@scope/ok@1.0.0@@@1", { name: "@scope/ok", version: "1.0.0" })
pkg("yallist@3.1.1@@@1", { name: "yallist", version: "3.1.1" })

// corrupt: folder name says 5.1.1, manifest says 11.6.0
pkg("lru-cache@5.1.1@@@1", { name: "lru-cache", version: "11.6.0" })
// corrupt: scoped package, folder name is one patch behind the manifest
pkg("@scope/drift@1.2.3@@@1", { name: "@scope/drift", version: "1.2.4" })
// corrupt: no package.json at all
pkg("orphan@2.0.0@@@1", null)

const run = (...args) => spawnSync(process.execPath, [script, "--dir", cache, ...args], { encoding: "utf8" })

const report = run("--json")
const parsed = JSON.parse(report.stdout.slice(report.stdout.indexOf("{")))
const corrupt = parsed.corrupt.map((item) => item.display).sort()

assert.deepEqual(
  corrupt,
  ["@scope/drift@1.2.3@@@1", "lru-cache@5.1.1@@@1", "orphan@2.0.0@@@1"],
  `unexpected corrupt set: ${JSON.stringify(corrupt)}`,
)
assert.equal(parsed.scanned.packages, 6, "every package folder must be scanned")
// `--json` is the machine-readable mode: it always reports and exits 0 when the
// scan itself succeeded, so build scripts can parse it without special-casing.
assert.equal(report.status, 0, "--json reports and exits 0")

// Reporting without --fix leaves the cache alone and exits 1.
const dry = run()
assert.equal(dry.status, 1, "corruption without --fix must exit 1")
assert.ok(dry.stdout.includes("lru-cache@5.1.1@@@1: expected 5.1.1, found 11.6.0"), dry.stdout)
assert.ok(existsSync(join(cache, "lru-cache@5.1.1@@@1")), "dry run must not delete")

// --fix deletes exactly the corrupt entries.
const fix = run("--fix")
assert.equal(fix.status, 0, "--fix exits 0 when everything it found was repaired")
assert.ok(!existsSync(join(cache, "lru-cache@5.1.1@@@1")))
assert.ok(!existsSync(join(cache, "@scope/drift@1.2.3@@@1")))
assert.ok(!existsSync(join(cache, "orphan@2.0.0@@@1")))
assert.ok(existsSync(join(cache, "lru-cache@11.5.4@@@1")), "healthy package must survive")
assert.ok(existsSync(join(cache, "@scope/ok@1.0.0@@@1")), "healthy scoped package must survive")
assert.ok(existsSync(join(cache, "yallist@3.1.1@@@1")))

// A second pass finds nothing.
const again = run()
assert.equal(again.status, 0)
assert.ok(again.stdout.includes("bun cache OK"), again.stdout)

// An explicitly named cache that does not exist is a typo or a bad path: fail.
const missing = spawnSync(process.execPath, [script, "--dir", join(cache, "does-not-exist")], { encoding: "utf8" })
assert.equal(missing.status, 2, "a missing explicit cache directory must exit 2")

// An unset default cache is simply a machine that never installed anything yet.
// CI starts exactly there, so this must report clean instead of failing.
const absent = join(cache, "never-created")
const empty = spawnSync(process.execPath, [script], {
  encoding: "utf8",
  env: { ...process.env, BUN_INSTALL_CACHE_DIR: absent },
})
assert.equal(empty.status, 0, `absent default cache must exit 0: ${empty.stdout}${empty.stderr}`)
assert.ok(empty.stdout.includes("bun cache empty"), empty.stdout)
const emptyJson = spawnSync(process.execPath, [script, "--json"], {
  encoding: "utf8",
  env: { ...process.env, BUN_INSTALL_CACHE_DIR: absent },
})
assert.equal(emptyJson.status, 0)
const emptyState = JSON.parse(emptyJson.stdout.slice(emptyJson.stdout.indexOf("{")))
assert.equal(emptyState.exists, false)
assert.deepEqual(emptyState.corrupt, [])

// Against whatever real cache this machine has, the script reports and does not
// mutate it. A fresh runner may have none, which is fine too.
const real = spawnSync(process.execPath, [script, "--json"], { encoding: "utf8" })
assert.equal(real.status, 0, real.stderr)
const realState = JSON.parse(real.stdout.slice(real.stdout.indexOf("{")))
assert.ok(typeof realState.scanned.packages === "number")
assert.ok(Array.isArray(realState.corrupt))

rmSync(cache, { recursive: true, force: true })
console.log(`${new Date().toISOString()} PASS bun cache check: reports, fixes, keeps healthy entries, exit codes`)
