import { Window } from "happy-dom"
import { createElement } from "react"
import { readFileSync } from "node:fs"

/**
 * Verify the importer now goes through the host picker.
 *
 * The bundle cliks a hidden `<input type="file">`; our shim must intercept that
 * click, call the injected picker, and hand the file back to the upstream
 * onChange as a real File.
 */

const window = new Window({ url: "http://localhost/" })
const g = globalThis as unknown as Record<string, unknown>
g.window = window
g.document = window.document
g.navigator = window.navigator
g.HTMLElement = window.HTMLElement
g.Element = window.Element
g.Node = window.Node
g.CustomEvent = window.CustomEvent
g.Event = window.Event
g.File = window.File
g.DataTransfer = (window as any).DataTransfer
g.MutationObserver = window.MutationObserver
g.getComputedStyle = window.getComputedStyle.bind(window)
// happy-dom has no FileReader; the desktop renderer does. Provide the minimum
// the upstream importer uses so the test exercises the real path.
g.FileReader = class {
  result: string | null = null
  onload: (() => void) | null = null
  onerror: ((error?: unknown) => void) | null = null
  readAsText(file: { text(): Promise<string> }) {
    void file.text().then((text) => {
      this.result = text
      this.onload?.()
    })
  }
}
window.document.body.innerHTML = '<div id="root"></div>'

const vendor = readFileSync("vendor/jet-hub.js", "utf8")
const primitives = await import("../src/gui/primitives.ts")
const { installFilePicker } = await import("../src/gui/jethub-install.ts")
const ReactDOM = await import("react-dom/client")
const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": await import("react-dom"),
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

const registrations: any[] = []
let loaded: any
const loader = { load(entry: any) { loaded = entry.factory((id: string) => externals[id]) } }
;(g as any).__ModuleLoader__ = loader
;(window as any).__ModuleLoader__ = loader
new Function(vendor)()

const noop = () => {}
const rpc = async (_m: string, _e: string, body: any) => {
  const method = body?.method
  if (method === "backup.status") return { ok: true, value: { accounts: 28, withoutExpiry: 4, accountList: [] } }
  if (method === "provider.getOrder") return { ok: true, value: { order: ["trae"] } }
  if (method === "provider.status") return { ok: true, value: { statuses: {} } }
  if (method === "account.list") return { ok: true, value: { accounts: [] } }
  return { ok: true, value: {} }
}

loaded.apply({
  slots: {
    register(o: any, c: any) { registrations.push({ ...o, component: c }); return noop },
    inject(_n: string, cb: () => unknown) { cb(); return noop },
  },
  connection: { rpc: { call: rpc }, fetch: { register: noop } },
  effect(fn: () => unknown) { fn(); return noop },
  inject(_d: string[], cb: (s: object) => unknown) { cb({}); return noop },
  get: () => undefined,
  modelDirectories: { directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }) }, load: async () => {} }) },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
})

// Inject the picker shim the real view installs.
let pickCalls = 0
const backup = JSON.stringify({ format: "dsh-codearts-auth/backup", version: 1, accounts: [], credentials: {} })
const dispose = installFilePicker(
  {
    async pick() {
      pickCalls++
      return ["C:/tmp/backup.json"]
    },
  },
  async () => backup,
)

const main = registrations.find((r) => r.name === "main" && r.key === "jet-hub")!
const root = ReactDOM.createRoot(window.document.getElementById("root")!)
root.render(createElement(main.component, main.inject?.() ?? {}))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
await sleep(2000)

const buttons = () => [...window.document.querySelectorAll("button")]
const byText = (t: string) => buttons().find((b) => (b.textContent ?? "").trim() === t)

byText("设置")?.click()
await sleep(1000)
buttons().find((b) => (b.textContent ?? "").includes("备份"))?.click()
await sleep(1000)

const restore = byText("恢复")
console.log("恢复 found:", Boolean(restore))
restore?.click()
await sleep(1200)

console.log("host picker calls:", pickCalls)
const page = (window.document.body.textContent ?? "").replace(/\s+/g, " ")
console.log("import dialog opened:", ["确认导入", "整体还原", "单独导入", "下一步"].some((k) => page.includes(k)))

dispose()
process.exit(0)
