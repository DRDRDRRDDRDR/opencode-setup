import { afterEach, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import server from "../src/index.ts"
import { DEFAULT_REGISTRY_URL } from "../src/constants.ts"
import pkg from "../package.json"
import en from "../gui/locales/en.json"
import zh from "../gui/locales/zh.json"

const manifest = Bun.TOML.parse(readFileSync(pkg.exports["./gui-experimental"], "utf8"))
const remote = { serverKey: "a", serverName: "sample", transport: "sse", url: "https://example.invalid/mcp" }
const local = { serverKey: "b", serverName: "local", transport: "stdio", command: "example" }
const connectors = [
  { id: "docs", name: "Docs", category: "开发工具", auth: { mode: "api-key" }, servers: [remote, local] },
  { id: "cloud", name: "Cloud", category: "其他", auth: { mode: "oauth2-pkce" },
    servers: [{ ...remote, serverName: "cloud" }] },
  { id: "external", name: "External", servers: [{ ...remote, serverName: "external" }] },
]
const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

async function backend(db = new Map()) {
  const configs = new Map()
  let transform, api
  function reload() {
    configs.clear()
    transform(configs)
  }
  await server.setup({
    storage: { get: (key) => db.get(key), set: (key, value) => db.set(key, JSON.parse(JSON.stringify(value))) },
    mcp: {
      transform: (handler) => { transform = handler }, reload,
      list: () => ({ data: [{ name: "external", status: { status: "connected" } }] }),
    },
    rpc: { register: (contract, methods) => {
      expect(contract.id).toBe(manifest.id)
      api = methods
    } },
  })
  reload()
  globalThis.fetch = async () => Response.json({ connectors })
  return { api, db, configs }
}

function signal() {
  let version = 0
  const callbacks = []
  return { Version: () => version, Connect: (callback) => callbacks.push(callback), Fire: (...args) => {
    version++
    callbacks.forEach((callback) => callback(...args))
  } }
}
function value(initial) {
  const Changed = signal()
  const set = (next) => { initial = next; Changed.Fire(next) }
  return { Text: () => initial, SetText: set, Changed, Submitted: signal(), Get: () => initial, Set: set }
}

// Evaluate the actual CommonJS sources with only the services supplied by the GUI contract.
function desktop(api) {
  const queued = [], opened = [], notices = [], stores = {}, specs = {}, requests = []
  const task = { defer: (fn) => queued.push(fn), wait: async () => 1 }
  const ui = new Proxy({}, { get: (_, kind) => (props, children) => ({ kind, props, children }) })
  function load(name) {
    if (name === "@opencode/plugin") return { defineApp: (fn) => fn, defineWindow: (fn) => fn }
    if (name === "@opencode/ui") return ui
    const source = readFileSync(`gui/${name.replace(/\.js$/, "")}.js`, "utf8")
    const mod = {}
    new Function("module", "require", "task", source)(mod, load, task)
    return mod.exports
  }
  let dialog
  const services = {
    I18n: { T: (k) => en[k] || k, Changed: signal(), Date: () => "date" },
    App: { Locale: () => "en", Version: "2.6.1", HostWindowCount: () => 1 },
    Servers: { Current: () => "local", Changed: signal() }, Sessions: { RoutedChanged: signal() },
    System: { OpenExternal: (url) => opened.push(url) },
    Toast: { Success: (s) => notices.push(s), Error: (_, s) => notices.push(s), Info: (s) => notices.push(s) },
    Layout: { TogglePanel: (id) => opened.push(id), OpenSettings: (id) => opened.push(id) },
    Dialog: { ConfirmAsync: async () => true, Open: (id) => { dialog = id }, Close: () => { dialog = null }, IsOpen: (id) => dialog === id },
    Store: { Value: (key, initial) => stores[key] = value(initial) },
    Server: {
      EncodeUri: encodeURIComponent, OnEvent: signal, Connected: signal(),
      RpcAsync: async (id, method, input, opts) => {
        expect(id).toBe(server.id)
        expect(opts.server).toBe("local")
        requests.push(method)
        return { ok: true, json: { output: await api[method](input) } }
      },
    },
  }
  const ctx = { id: manifest.id, CreateSignal: signal, CreateEditor: value, Disposing: signal(), services }
  for (const type of ["Panel", "Command", "MenubarItem", "TitlebarItem", "SettingsPage", "Dialog"]) {
    ctx[`Add${type}`] = (spec) => { specs[spec.id] = spec }
  }
  load(manifest.app)(ctx)
  load(manifest.entry)(ctx)
  const view = { Handler: (fn) => fn, Memo: (_, __, fn) => fn() }
  function flatten(node) {
    if (!node) return []
    return [node, ...(Array.isArray(node.children) ? node.children.flatMap(flatten) : [])]
  }
  const render = (id = manifest.id) => flatten(specs[id].render(view))
  const find = (kind, text, id) => render(id).find((n) => n.kind === kind && (!text || n.props.text === text))?.props
  const flush = () => Promise.all(queued.splice(0).map((fn) => fn()))
  return { specs, opened, notices, requests, stores, services, render, find, flush, client: load("client").client(ctx) }
}

test("manifest, localized commands, native menu, panel launcher and preferences", async () => {
  expect(manifest).toMatchObject({ id: server.id, version: pkg.version, contract: "1.21", capabilities: ["server-write"] })
  expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  const d = desktop((await backend()).api)
  expect(Object.keys(d.stores).sort()).toEqual(manifest.stores.map((s) => s.name).sort())
  expect(d.stores["registry-url"].Get()).toBe(DEFAULT_REGISTRY_URL)
  d.specs.open.run()
  d.specs.toggle.run()
  d.specs.about.run()
  expect(d.notices).toContain(en.title)
  expect(d.specs.main.launcher).toBe(true)
  d.find("button", en["panel.open"], "main").onPress()
  await d.flush()
  expect(d.opened).toEqual([server.id, "main", server.id])
  expect(d.requests).toEqual(["installedList"])
  expect(d.specs.status.show()).toBeNull()
  d.find("switch").onChange()
  expect(d.specs.status.show().label).toBe("MCP")
  await d.flush()
  const editor = d.render().find((n) => n.kind === "field" && n.props.label === en["settings.registry"]).props.editor
  editor.SetText("https://new.invalid")
  editor.Submitted.Fire()
  await d.flush()
  expect(d.stores["registry-url"].Get()).toBe("https://new.invalid")
  d.find("button", en["settings.registry.reset"]).onPress()
  await d.flush()
  expect(editor.Text()).toBe(DEFAULT_REGISTRY_URL)
})

test("market search, category, required fields, selection, storage replay, toggle, remove and external protection", async () => {
  const { db, api, configs } = await backend()
  const d = desktop(api)
  d.render()
  await d.flush()
  expect(d.find("virtualList").count).toBe(3)
  d.find("select").onChange({ value: "开发工具" })
  expect(d.find("virtualList").count).toBe(1)
  d.find("field").editor.SetText("cloud")
  expect(d.find("virtualList")).toBeUndefined()
  d.find("field").editor.SetText("docs")
  await d.find("virtualList").renderRow(0).props.onPress()
  const submit = () => d.find("button", en["connector.install"], "connector").onPress()
  await submit()
  expect(d.requests).not.toContain("install")
  const input = d.find("field", null, "connector")
  expect(input.secure).toBe(true)
  input.editor.SetText("fixture")
  d.find("checkbox", "sample", "connector").onChange()
  await submit()
  expect(input.editor.Text()).toBe("")
  expect([...configs.keys()]).toEqual(["local"])
  expect(configs.get("local").environment.API_KEY).toBe("fixture")
  expect((await backend(db)).configs.get("local").command).toEqual(["example"])
  expect(JSON.stringify(await api.installedList())).not.toContain("fixture")
  await d.find("switch", null, "main").onChange()
  expect(configs.get("local").disabled).toBe(true)
  d.services.Dialog.ConfirmAsync = async () => false
  await d.find("button", en["installed.remove"]).onPress()
  expect(configs.size).toBe(1)
  d.services.Dialog.ConfirmAsync = async () => true
  await d.find("button", en["installed.remove"]).onPress()
  expect(configs.size).toBe(0)
  expect(d.find("switch", null, "main")).toBeUndefined()
  await expect(api.install({ connectorId: "external", credentials: {}, serverKeys: ["a"] })).rejects.toThrow("not managed")
})

test("OAuth uses the integration attempt, waits for callback, retries 404 and surfaces denied requests", async () => {
  const { api, configs } = await backend()
  const d = desktop(api)
  const calls = []
  const results = [
    [{ name: "cloud", integrationID: "mcp/cloud" }], { methods: [{ type: "oauth", id: "browser" }] },
    { attemptID: "abc", url: "https://example.invalid/authorize", mode: "auto" },
    { status: "pending" }, { status: "complete" }, 404, 204, 401,
  ]
  d.services.Server.RequestAsync = async (method, path, body) => {
    calls.push([method, path, body])
    const data = results.shift()
    return typeof data === "number" ? { status: data, ok: data === 204 } : { ok: true, json: { data } }
  }
  d.render()
  await d.flush()
  await d.find("virtualList").renderRow(1).props.onPress()
  await d.find("button", en["connector.install"], "connector").onPress()
  expect(configs.get("cloud").oauth).toEqual({})
  expect(calls[2]).toEqual(["POST", "/api/integration/mcp%2Fcloud/connect/oauth", { methodID: "browser" }])
  expect(calls[4][1]).toEndWith("/oauth/abc")
  expect(calls[5][1]).toBe("/api/experimental/mcp/cloud/connect")
  expect(calls[6]).toEqual(calls[5])
  expect(d.opened).toEqual(["https://example.invalid/authorize"])
  await expect(d.client.connect("cloud", false)).rejects.toThrow("401")
  expect(calls).toHaveLength(8)
})

test("catalog caches successful reads and falls back only for the same registry", async () => {
  const { api } = await backend()
  await api.catalogList({})
  globalThis.fetch = async () => { throw new Error("offline") }
  expect((await api.catalogList({})).stale).toBeUndefined()
  expect(await api.catalogList({ refresh: true })).toMatchObject({ stale: true, warning: "offline" })
  await expect(api.catalogList({ registryUrl: "https://new.invalid" })).rejects.toThrow("offline")
})

test("OAuth failure leaves the installed record and allows sign-in retry", async () => {
  const { api, configs } = await backend()
  const d = desktop(api)
  const responses = [
    [{ name: "cloud", integrationID: "mcp/cloud" }], { methods: [{ type: "oauth", id: "browser" }] },
    { attemptID: "abc", url: "https://example.invalid/authorize" }, { status: "failed", message: "cancelled" },
  ]
  d.services.Server.RequestAsync = async () => ({ ok: true, json: { data: responses.shift() } })
  d.render()
  await d.flush()
  await d.find("virtualList").renderRow(1).props.onPress()
  await d.find("button", en["connector.install"], "connector").onPress()
  expect(configs.has("cloud")).toBe(true)
  expect(d.find("button", en["installed.login"], "connector").disabled).toBe(false)
  expect(d.notices).not.toContain(en["connector.oauth.success"])
})
