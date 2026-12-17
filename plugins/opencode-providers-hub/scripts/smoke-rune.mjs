import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

const source = readFileSync(new URL("../rune/init.js", import.meta.url), "utf8")
const mod = {}
const calls = []
const ui = {
  col: (_, items) => items, row: (_, items) => items, settingsList: (_, items) => items,
  text: (text) => ({ text }), button: (props) => props, embed: (props) => props,
  settingsRow: (props, control) => ({ row: props, control }), switch: (props) => props,
  select: (props) => props, dialogHeader: (props) => ({ header: props }),
}
const plugin = { defineWindow: (fn) => fn }
const web = { css: "css", prelude: "prelude", boot: "boot" }
const runtime = "runtime-source"
const bundle = "bundle-source"
const files = { "./web.js": web, "./embed-runtime.js": runtime, "./embed-bundle.js": bundle }
let signalFires = 0
let taskQueue = []
const task = { defer(fn) { taskQueue.push(fn) }, spawn(fn) { taskQueue.push(fn) } }
runInNewContext(source, {
  module: mod,
  task,
  require(id) {
    if (id === "@opencode/ui") return ui
    if (id === "@opencode/plugin") return plugin
    assert.ok(Object.hasOwn(files, id), `unexpected require: ${id}`)
    return files[id]
  },
})

let dialog = null
let settings = null
let command = null
const callsSeen = []
let fail = false
let state = "ready"
const messageHandlers = []
const posts = []
let embedHtml = ""
const embeds = {
  Available: () => true,
  async CreateAsync(options) {
    embedHtml = options.html
    return "embed-1"
  },
  Close() {},
  State() {
    return { status: state, error: state === "error" ? "engine crashed" : "" }
  },
  PostMessage(id, message) {
    posts.push({ id, message })
    return true
  },
  Message: { Connect: (fn) => messageHandlers.push(fn) },
  Changed: { Connect() {} },
}
const server = {
  async RpcAsync(id, method, input) {
    assert.equal(id, "providers-hub")
    callsSeen.push({ method, input })
    if (fail) return { ok: false, status: 503 }
    if (method === "call") {
      const name = input.method
      if (name === "provider.getOrder") return { ok: true, json: { output: { result: { result: { ok: true, value: { order: ["trae"] } } } } } }
      return { ok: true, json: { output: { result: { result: { ok: false, error: { message: `unknown method: ${name}`, code: "bad-request" } } } } } }
    }
    if (method === "visionGet") return { ok: true, json: { output: { settings: { enabled: true, model: "trae/m1" }, available: true } } }
    if (method === "visionModels") return { ok: true, json: { output: { models: [{ id: "trae/m1", name: "M1", provider: "trae" }] } } }
    if (method === "visionSet") return { ok: true, json: { output: { settings: { enabled: input.enabled, model: input.model } } } }
    throw new Error(`unexpected rpc ${method}`)
  },
}
let opened = ""
const saved = []
const layout = { OpenSettings(id) { opened = id } }
const services = {
  Server: server, Embeds: embeds,
  Dialog: {
    Open(id) { dialog.open = id }, Close() { dialog.open = "" },
    IsOpen(id) { return dialog.open === id },
  },
  Theme: { IsDark: () => true, Changed: { Connect() {} } },
  Workspace: { async SaveFileAsAsync(name, content) { saved.push({ name, content }); return true } },
  System: { OpenExternal(url) { opened = url } },
  Toast: { Error() {} },
  Layout: layout,
}
mod.exports({
  AddDialog(spec) { dialog = { spec, open: "" } },
  AddSettingsPage(spec) { settings = spec },
  AddCommand(spec) { command = spec },
  GetService(name) { return services[name] },
  services,
  Disposing: { Connect() {} },
  CreateSignal: () => ({ Fire() { signalFires += 1 }, Version: () => signalFires }),
})

assert.ok(dialog && dialog.spec.id === "hub")
assert.equal(dialog.spec.size, "fullscreen")
assert.ok(settings && settings.id === "hub")
assert.equal(command.id, "manage")

// Opening the command creates the embed and opens the fullscreen dialog.
command.run()
await new Promise((r) => setTimeout(r, 20))
assert.equal(dialog.open, "hub", "dialog should open after the embed is created")
assert.ok(embedHtml.includes("runtime-source"), "runtime inlined into the embed document")
assert.ok(embedHtml.includes("bundle-source"), "vendor bundle inlined into the embed document")
assert.ok(embedHtml.includes("prelude") && embedHtml.includes("boot"), "prelude and boot inlined")
assert.ok(embedHtml.includes("--dsw-alias-bg-layer-1"), "dark theme variables inlined")
assert.ok(embedHtml.includes("<script>runtime-source</script>"), "sources are inlined as executable scripts, not strings")
assert.ok(!embedHtml.includes('"runtime-source"'), "runtime is not JSON-quoted")

// The embedded page posts messages through window.opencode.postMessage; the
// host receives them through Embeds.Message as (embedId, payload).
const deliver = (payload) => messageHandlers.forEach((fn) => fn("embed-1", payload))
deliver({ kind: "ready" })
assert.ok(posts.some((p) => p.message.kind === "theme" && typeof p.message.css === "string"), "theme pushed on ready")

deliver({ kind: "rpc", id: "r1", method: "provider.getOrder", payload: {} })
await new Promise((r) => setTimeout(r, 10))
const reply = posts.find((p) => p.message.kind === "rpcReply" && p.message.id === "r1")
assert.ok(reply && reply.message.ok === true, "rpc reply delivered")
assert.deepEqual(reply.message.value, { order: ["trae"] })

deliver({ kind: "rpc", id: "r2", method: "account.delete", payload: {} })
await new Promise((r) => setTimeout(r, 10))
const failedReply = posts.find((p) => p.message.kind === "rpcReply" && p.message.id === "r2")
assert.ok(failedReply && failedReply.message.ok === false, "unknown hub method reports failure")

deliver({ kind: "rpc", id: "r3", method: "provider.getOrder", payload: {} })
// failure mode: service down
fail = true
deliver({ kind: "rpc", id: "r4", method: "provider.getOrder", payload: {} })
await new Promise((r) => setTimeout(r, 10))
const down = posts.find((p) => p.message.kind === "rpcReply" && p.message.id === "r4")
assert.ok(down && down.message.ok === false && /503/.test(down.message.error), "HTTP failure surfaced")
fail = false

deliver({ kind: "save", id: "s1", name: "usage.csv", content: "a,b" })
await new Promise((r) => setTimeout(r, 10))
assert.deepEqual(saved[0], { name: "usage.csv", content: "a,b" })
assert.ok(posts.some((p) => p.message.kind === "saveReply" && p.message.id === "s1" && p.message.ok === true))

deliver({ kind: "openExternal", url: "https://example.com/login" })
assert.equal(opened, "https://example.com/login")
deliver({ kind: "openExternal", url: "javascript:alert(1)" })
assert.equal(opened, "https://example.com/login", "non-http urls are not opened")

// Engine error state is reflected in the dialog and settings page.
state = "error"
dialog.open = ""
command.run()
await new Promise((r) => setTimeout(r, 20))
const view = { Memo: (_k, _v, build) => build(), Handler: (fn) => fn }
const rendered = dialog.spec.render(view)
assert.ok(JSON.stringify(rendered).includes("engine crashed"))

// Settings page: opening it schedules the fullscreen dialog; the page itself
// shows the fallback button. The vision entry renders the native page.
dialog.open = ""
const page = settings.render(view, {})
taskQueue.splice(0).forEach((fn) => fn())
await new Promise((r) => setTimeout(r, 10))
assert.equal(dialog.open, "hub", "settings page opens the dialog")
const visionPage = settings.render(view, { target: "hub.vision" })
assert.ok(JSON.stringify(visionPage).includes("正在读取识图设置"))
// Dismissing the dialog leaves the page with its reopen button and does not
// navigate away or reopen the dialog.
const openedBefore = opened
dialog.spec.onDismiss()
dialog.open = "" // the host closes the dialog itself before calling onDismiss
assert.equal(opened, openedBefore, "dismiss stays on the page")
taskQueue.splice(0).forEach((fn) => fn())
await new Promise((r) => setTimeout(r, 10))
assert.equal(dialog.open, "", "dismiss does not reopen automatically")
const again = settings.render(view, {})
assert.ok(JSON.stringify(again).includes("打开原版 Jet Hub 界面"))
taskQueue.splice(0).forEach((fn) => fn())
await new Promise((r) => setTimeout(r, 10))
assert.equal(dialog.open, "", "auto-open happens once per plugin lifetime")

console.log(new Date().toISOString(), "PASS Rune Hub embed: fullscreen dialog, inlined vendor UI, RPC bridge, save/openExternal, theme, engine error")
process.exit(0)
