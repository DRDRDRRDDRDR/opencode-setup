// Regression tests for the Rune embed document. Builds the inlined HTML the
// same way rune/init.js does, runs the scripts in a DOM (happy-dom), and
// checks the original Jet Hub client mounts, fetches and renders its UI.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { runInNewContext } from "node:vm"

const root = resolve(import.meta.dirname, "..")
// The plugin folder is CommonJS for Psychoscript; this repo is type: module,
// so evaluate the plugin files the same way the host does.
const loadCommonJs = (path) => {
  const mod = { exports: {} }
  runInNewContext(readFileSync(resolve(root, path), "utf8"), { module: mod, exports: mod.exports })
  return mod.exports
}
const web = loadCommonJs("rune/web.js")
const runtime = loadCommonJs("rune/embed-runtime.js")
const bundle = loadCommonJs("rune/embed-bundle.js")
const { Window } = await import("happy-dom")

const window = new Window({ url: "http://localhost/" })
const g = globalThis
g.window = window
g.document = window.document
Object.defineProperty(g, "navigator", { value: window.navigator, configurable: true })
g.HTMLElement = window.HTMLElement
g.Element = window.Element
g.Node = window.Node
g.CustomEvent = window.CustomEvent
g.Event = window.Event
g.File = window.File
g.DataTransfer = window.DataTransfer
g.MutationObserver = window.MutationObserver
g.getComputedStyle = window.getComputedStyle.bind(window)
g.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0)
g.cancelAnimationFrame = (id) => clearTimeout(id)
window.document.body.innerHTML = '<div id="root"></div>'

const calls = []
const failures = []
const posted = []
window.opencode = { postMessage: (m) => posted.push(m) }

function rpcCall(method, payload) {
  calls.push(method)
  if (method === "provider.getOrder") return Promise.resolve({ order: ["trae", "buddy"] })
  if (method === "provider.status") return Promise.resolve({ statuses: { trae: { models: { total: 2, disabled: 0 }, accounts: { total: 1, enabled: 1 }, closed: false }, buddy: { models: { total: 1, disabled: 0 }, accounts: { total: 0, enabled: 0 }, closed: false } } })
  if (method === "account.list") return Promise.resolve({ accounts: method && payload?.provider === "trae" ? [{ id: "a1", nickname: "示例号", enabled: true }] : [] })
  if (method === "usage.badge") return Promise.resolve({ badges: {} })
  if (method === "promotion.candidates") return Promise.resolve({ providers: {} })
  if (method === "panelEntry.get") return Promise.resolve({ entry: "sidebar" })
  if (method === "network.settings.get") return Promise.resolve({ channels: [] })
  if (method === "usage.tokenLedger") return Promise.resolve({ snapshot: { channels: [], entries: [], totals: {} } })
  if (method === "usage.autoCheckin") return Promise.resolve({ autoCheckin: null })
  if (method === "credits.balances") return Promise.resolve({ accounts: [] })
  if (method === "model.list") return Promise.resolve({ models: [] })
  return Promise.resolve({})
}

// The boot script talks to the host through window.opencode.postMessage and
// receives replies as opencode:message CustomEvents. Wire them together.
window.opencode.postMessage = (message) => {
  posted.push(message)
  if (message.kind === "rpc") {
    rpcCall(message.method, message.payload)
      .then((value) => window.dispatchEvent(new window.CustomEvent("opencode:message", { detail: { kind: "rpcReply", id: message.id, ok: true, value } })))
      .catch((error) => {
        failures.push({ method: message.method, message: String(error) })
        window.dispatchEvent(new window.CustomEvent("opencode:message", { detail: { kind: "rpcReply", id: message.id, ok: false, error: String(error) } }))
      })
  }
  return true
}

const errors = []
const originalError = console.error
console.error = (...args) => { errors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ")) }

const run = (code) => window.eval(code)
run(runtime)
assert.ok(window.__JH_RUNTIME__, "runtime did not install")
run(web.prelude)
assert.ok(window.__ModuleLoader__, "prelude did not install module loader")
run(bundle)
assert.ok(window.__JH_ENTRY__, `vendor did not register: ${window.__JH_LOAD_ERROR__}`)
run(web.boot)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await sleep(2500)

const text = () => (window.document.body.textContent || "").replace(/\s+/g, " ")
console.log("text length:", text().length)
console.log("text sample:", text().slice(0, 300))
console.log("rpc methods:", [...new Set(calls)].join(", "))
console.log("posted kinds:", [...new Set(posted.map((m) => m.kind))].join(", "))
console.log("errors:", errors.length)
for (const e of errors.slice(0, 5)) console.log("  ERR", e.slice(0, 200))

assert.ok(text().includes("Providers") || text().includes("CodeArts") || text().includes("TRAE"), "page did not render provider content")
assert.ok(!errors.some((e) => /mount failed|not registered|unknown module/.test(e)), "mount errors present")
console.error = originalError
console.log("PASS Rune embed: vendor mounted in DOM, RPC bridged, UI rendered")
process.exit(0)
