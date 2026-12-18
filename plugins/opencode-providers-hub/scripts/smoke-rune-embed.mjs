// Regression tests for the Rune embed document. Builds the inlined HTML the
// same way rune/init.js does, runs the scripts in a DOM (happy-dom), and
// checks the original Jet Hub client mounts, fetches and renders its UI.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { runInNewContext } from "node:vm"
import { resolveDevModule } from "./lib/resolve-dev-module.mjs"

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
// happy-dom is a devDependency. A deployment that ships dist plus production
// node_modules does not have it, so the resolver falls back to a temp install
// instead of failing the whole smoke test with MODULE_NOT_FOUND.
const { Window } = await import(pathToFileURL(
  resolve(await resolveDevModule("happy-dom", "21.0.4", root)),
).href)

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
const openExternal = []
const savedFiles = []
const picked = { files: [{ name: "backup.json", text: JSON.stringify({ accounts: [] }) }] }
window.opencode.postMessage = (message) => {
  posted.push(message)
  const reply = (detail) => window.dispatchEvent(new window.CustomEvent("opencode:message", { detail }))
  if (message.kind === "rpc") {
    rpcCall(message.method, message.payload)
      .then((value) => reply({ kind: "rpcReply", id: message.id, ok: true, value }))
      .catch((error) => {
        failures.push({ method: message.method, message: String(error) })
        reply({ kind: "rpcReply", id: message.id, ok: false, error: String(error) })
      })
  }
  if (message.kind === "openExternal") openExternal.push(message.url)
  if (message.kind === "save") {
    savedFiles.push({ name: message.name, content: message.content })
    reply({ kind: "saveReply", id: message.id, ok: true })
  }
  if (message.kind === "pickFile") {
    const file = picked.files[0]
    reply({ kind: "pickReply", id: message.id, ok: !!file, cancelled: !file, name: file?.name, text: file?.text })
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

// --- Bridge helpers the original client relies on ---
// window.open -> external browser request; the returned stub is what the
// vendored login flow checks (`!loginWindow || loginWindow.closed`).
const opened = window.__jhOpen("https://example.com/login")
assert.ok(opened && opened.closed === false, "window.open stub reports an open window")
opened.close()
assert.equal(opened.closed, true, "close marks the stub closed")
assert.deepEqual(openExternal, ["https://example.com/login"], "http(s) URLs go to the host browser")
assert.equal(window.__jhOpen("javascript:alert(1)") && openExternal.length, 1, "non-http URLs are not forwarded")

// confirm/alert bridge: a DOM modal inside the embed resolves the promise.
const confirmPromise = window.__jhConfirm("删除账号？")
const overlay = [...window.document.body.children].find((el) => el.style && el.style.zIndex === "2147483000")
assert.ok(overlay, "confirm opens an in-embed modal")
const confirmButton = [...overlay.querySelectorAll("button")].find((b) => b.textContent === "确定")
assert.ok(confirmButton, "confirm modal has a confirm button")
confirmButton.click()
assert.equal(await confirmPromise, true, "confirm resolves true on 确定")
const cancelPromise = window.__jhConfirm("再删一次？")
const overlay2 = [...window.document.body.children].find((el) => el.style && el.style.zIndex === "2147483000")
const cancelButton = [...overlay2.querySelectorAll("button")].find((b) => b.textContent === "取消")
cancelButton.click()
assert.equal(await cancelPromise, false, "confirm resolves false on 取消")
const alertPromise = window.__jhAlert("保存失败")
const overlay3 = [...window.document.body.children].find((el) => el.style && el.style.zIndex === "2147483000")
assert.ok(overlay3.textContent.includes("保存失败"), "alert shows its message")
;[...overlay3.querySelectorAll("button")].find((b) => b.textContent === "知道了").click()
await alertPromise
assert.ok(![...window.document.body.children].some((el) => el.style && el.style.zIndex === "2147483000"), "modal removed after close")

// Hidden file input click -> host picker -> real File -> change event.
const input = window.document.createElement("input")
input.type = "file"
input.style.display = "none"
let changeFired = false
input.addEventListener("change", () => { changeFired = true })
window.document.body.appendChild(input)
input.click()
await sleep(200)
assert.ok(changeFired, "picked backup file reaches the input's change handler")
assert.equal(input.files && input.files.length, 1, "input receives a real File")
assert.equal(input.files[0].name, "backup.json")
input.remove()

// blob download anchor click -> host save request.
const csvBytes = new TextEncoder().encode("a,b\n1,2")
const originalCreate = window.URL.createObjectURL
const originalFetch = window.fetch
window.URL.createObjectURL = () => "blob:test-1"
window.fetch = async () => ({ arrayBuffer: async () => csvBytes.buffer })
const anchor = window.document.createElement("a")
anchor.href = "blob:test-1"
anchor.download = "usage.csv"
window.document.body.appendChild(anchor)
anchor.click()
await sleep(200)
anchor.remove()
window.URL.createObjectURL = originalCreate
window.fetch = originalFetch
assert.ok(savedFiles.some((f) => f.name === "usage.csv" && f.content.includes("a,b")), "download anchor content goes to host save")

console.error = originalError
console.log("bridge: openExternal", openExternal.length, "confirm/alert ok, pickFile ok, save ok")
console.log("PASS Rune embed: vendor mounted in DOM, RPC bridged, UI rendered")
process.exit(0)
