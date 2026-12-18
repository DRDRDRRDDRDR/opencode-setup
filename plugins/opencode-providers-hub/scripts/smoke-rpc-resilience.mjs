/**
 * Smoke test: setup() keeps the RPC surface even when the boot data is broken.
 *
 * The bug being guarded: the host disables a plugin whose setup or provider
 * transform throws, and a disabled plugin loses its RPC registrations. The
 * settings page then shows "RPC is unavailable: providers-hub" while the real
 * fault is a crash somewhere else. This test feeds setup() a poisoned model
 * cache and a throwing storage, then asserts that the RPC still registers and
 * that setup resolves instead of rejecting.
 */
import { pathToFileURL } from "node:url"
import { existsSync } from "node:fs"
import { resolve } from "node:path"

// Resolve the entry relative to this file. An absolute path tied to one
// developer's checkout made the script unrunnable anywhere else.
const ROOT = resolve(import.meta.dirname, "..")
const ENTRY = resolve(ROOT, "src", "index.ts")

// The plugin's source imports the host-provided and third-party packages from
// node_modules. A deployment directory that skipped `bun install` cannot run
// this test, and the raw MODULE_NOT_FOUND tells the operator nothing useful.
if (!existsSync(resolve(ROOT, "node_modules"))) {
  console.error(
    `smoke-rpc-resilience: dependencies are not installed in ${ROOT}\n` +
      `Install them first:\n  cd "${ROOT}"\n  bun install\n` +
      `Then re-run: node scripts/smoke-rpc-resilience.mjs`,
  )
  process.exit(3)
}

const results = []
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " :: " + detail : ""}`)
}

const mod = await import(pathToFileURL(ENTRY).href)
const plugin = mod.default
check("plugin exports id", plugin?.id === "providers-hub", String(plugin?.id))

/** Cache with entries the old code could not survive. */
const poisonedCache = [
  { id: "codearts/GLM-5.2", owned_by: "codearts", name: "GLM-5.2" },
  null,
  undefined,
  0,
  { owned_by: "broken" },
  { id: "buddy/glm-5.3-flash", owned_by: "buddy", name: "GLM 5.3 Flash", input: ["text", "image"] },
]

let registered = null
let setupError = null

const ctx = {
  storage: {
    get: async (key) => {
      if (key === "models.v1") return poisonedCache
      if (key === "vision.v1") throw new Error("vision storage exploded")
      return undefined
    },
    set: async () => {
      throw new Error("storage write exploded")
    },
  },
  provider: {
    transform: async (fn) => {
      await fn({
        add: () => {},
        remove: () => {},
      })
    },
    reload: async () => {
      throw new Error("provider reload exploded")
    },
  },
  mcp: {
    transform: async (fn) => {
      await fn({ set: () => {}, remove: () => {} })
    },
    reload: async () => {
      throw new Error("mcp reload exploded")
    },
  },
  rpc: {
    register: async (definition, handlers) => {
      registered = { definition, handlers }
      return { dispose() {}, events: { emit: async () => {} } }
    },
  },
}

try {
  const dispose = await plugin.setup(ctx)
  check("setup resolves with a dispose function", typeof dispose === "function", typeof dispose)
} catch (error) {
  setupError = error
  check("setup does not throw", false, String(error).slice(0, 300))
}

check("RPC still registers", !!registered, registered ? `id=${registered.definition?.id}` : "never called")

if (registered) {
  check(
    "registered id is providers-hub",
    registered.definition?.id === "providers-hub",
    String(registered.definition?.id),
  )
  for (const method of ["call", "visionGet", "visionSet", "visionModels", "readFile"]) {
    check(`handler present: ${method}`, typeof registered.handlers?.[method] === "function", typeof registered.handlers?.[method])
  }
  // visionGet must not throw even though the stored vision settings are broken.
  try {
    const got = await registered.handlers.visionGet({})
    check("visionGet survives broken storage", !!got && !!got.settings, JSON.stringify(got).slice(0, 120))
  } catch (error) {
    check("visionGet survives broken storage", false, String(error).slice(0, 200))
  }
  // call must report a readable error, not crash the RPC layer.
  try {
    await registered.handlers.call({ method: "usage.tokenLedger", payload: {} })
    check("call reports instead of crashing", false, "unexpectedly succeeded")
  } catch (error) {
    check("call reports instead of crashing", /not ready|Jet Hub/i.test(String(error)), String(error).slice(0, 160))
  }
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
if (setupError) console.log("setup error:", String(setupError).slice(0, 400))
process.exit(failed.length === 0 ? 0 : 1)
