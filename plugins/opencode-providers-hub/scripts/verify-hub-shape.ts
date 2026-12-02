import { Window } from "happy-dom"
import { createElement } from "react"
import { readFileSync } from "node:fs"

/**
 * The settings page must render the real Jet Hub tree.
 *
 * This one goes through `hub()` — the same unwrapping the view uses — so an
 * envelope-shape regression fails here instead of showing an empty panel.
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
g.MutationObserver = window.MutationObserver
g.getComputedStyle = window.getComputedStyle.bind(window)
window.document.body.innerHTML = '<div id="root"></div>'

const { hub } = await import("../src/gui/client.ts")

// The GUI client returns `{ result }`; `result` is the hub server frame.
const fake = {
  client: {
    rpc: () => ({
      call: async (body: { method: string; payload?: Record<string, unknown> }) => {
        const method = body.method
        let value: unknown = {}
        if (method === "provider.getOrder") value = { order: ["trae", "buddy"] }
        else if (method === "provider.status") value = { statuses: {} }
        else if (method === "account.list") value = { accounts: [] }
        else if (method === "credits.balances") value = { accounts: [] }
        else if (method === "panelEntry.get") value = { entry: "sidebar" }
        else if (method === "usage.tokenLedger") value = { snapshot: { channels: [], entries: [], totals: {} } }
        else if (method === "usage.tokenLedgerHistory") value = { history: [], totals: {} }
        return { result: { type: "server-response", rpcId: "t", result: { ok: true, value } } }
      },
    }),
  },
} as never

const vendor = readFileSync("vendor/jet-hub.js", "utf8")
const primitives = await import("../src/gui/primitives.ts")
const ReactDOM = await import("react-dom/client")
const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": await import("react-dom"),
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

const noop = () => {}
const regs: any[] = []
let loaded: any
const loader = { load(e: any) { loaded = e.factory((id: string) => externals[id]) } }
;(g as any).__ModuleLoader__ = loader
;(window as any).__ModuleLoader__ = loader
new Function(vendor)()
loaded.apply({
  slots: { register(o: any, c: any) { regs.push({ ...o, component: c }); return noop }, inject(_n: string, cb: () => unknown) { cb(); return noop } },
  connection: { rpc: { call: (m: string, e: string, body: any) => hub(fake, body.method, body.payload) }, fetch: { register: noop } },
  effect(fn: () => unknown) { fn(); return noop },
  inject(_d: string[], cb: (s: object) => unknown) { cb({}); return noop },
  get: () => undefined,
  modelDirectories: { directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }), subscribe: noop }, load: async () => {} }) },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
})

const entry = regs.find((r) => r.name === "main" && r.key === "jet-hub")
const root = window.document.getElementById("root")!
ReactDOM.createRoot(root).render(createElement(entry.component, entry.inject?.() ?? {}))
await new Promise((r) => setTimeout(r, 2500))

const text = (root.textContent ?? "").replace(/\s+/g, " ")
const showsProviders = /TRAE|CodeBuddy|渠道|供应商/.test(text)
const emptyPanel = text.length < 40
console.log("rendered chars:", text.length)
console.log("shows provider rows:", showsProviders)
console.log("preview:", text.slice(0, 160))
process.exit(showsProviders && !emptyPanel ? 0 : 1)
