import { Window } from "happy-dom"
import { createElement } from "react"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"

/**
 * End-to-end check of the strip's ledger overlay against *real* hub data.
 *
 * The RPC layer is faked only at the transport boundary: it answers with the
 * exact shape the desktop GUI client returns (`{ result: { type, rpcId, result } }`),
 * filled with payloads fetched from the live hub. Everything above that —
 * `hub()` unwrapping, the upstream panel, its history query — is the real code.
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

function live(method: string, payload: Record<string, unknown>): unknown {
  const data = JSON.stringify({ input: { method, payload } })
  const r = spawnSync(
    "C:/Users/DR/.bun/bin/opencode.exe",
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  try {
    return JSON.parse(r.stdout.trim()).output.result.result
  } catch {
    return { ok: false, error: { message: "live call failed" } }
  }
}

const cache = new Map<string, unknown>()
const fake = {
  client: {
    rpc: () => ({
      call: async (body: { method: string; payload?: Record<string, unknown> }) => {
        const key = `${body.method}:${JSON.stringify(body.payload ?? {})}`
        if (!cache.has(key)) cache.set(key, live(body.method, body.payload ?? {}))
        // The GUI client resolves with `{ result }`, where `result` is the hub's
        // server-response frame — exactly what the CLI prints under `output`.
        return { result: cache.get(key) }
      },
    }),
  },
} as never

const rpc = (method: string, payload: unknown) => hub(fake, method, payload)

const vendor = readFileSync("vendor/jet-hub.js", "utf8")
const primitives = await import("../src/gui/primitives.ts")
const ReactDOM = await import("react-dom/client")
const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": await import("react-dom"),
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

const noop = () => {}
let loaded: any
const loader = { load(e: any) { loaded = e.factory((id: string) => externals[id]) } }
;(g as any).__ModuleLoader__ = loader
;(window as any).__ModuleLoader__ = loader
new Function(vendor)()
loaded.apply({
  slots: { register(_o: any, _c: any) { return noop }, inject(_n: string, cb: () => unknown) { cb(); return noop } },
  connection: { rpc: { call: noop }, fetch: { register: noop } },
  effect(fn: () => unknown) { fn(); return noop },
  inject(_d: string[], cb: (s: object) => unknown) { cb({}); return noop },
  get: () => undefined,
  modelDirectories: { directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }), subscribe: noop }, load: async () => {} }) },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
})

const Panel = loaded.TokenLedgerPanel
const root = ReactDOM.createRoot(window.document.getElementById("root")!)
root.render(createElement(Panel, { rpcCall: rpc, onClose: () => {} }))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// History is fetched after the snapshot, so give both queries time.
for (let attempt = 0; attempt < 40; attempt++) {
  await sleep(500)
  const text = window.document.body.textContent ?? ""
  if (text.includes("还没有历史用量") || /历史用量[^。]{0,20}\d/.test(text) || text.includes("读取失败")) break
}

const { installLabelTranslation } = await import("../src/gui/labels.ts")
installLabelTranslation(window.document.body)
await sleep(300)

const page = (window.document.body.textContent ?? "").replace(/\s+/g, " ")
const empty = page.includes("还没有历史用量")
const failed = page.includes("历史用量读取失败")
const dsh = page.match(/\bDSH\b/g)?.length ?? 0
console.log("rpc methods:", [...cache.keys()].map((k) => k.split(":")[0]).join(", "))
console.log("history empty:", empty, "| history failed:", failed)
console.log("has real totals:", /历史总处理/.test(page))
console.log("bare DSH left:", dsh, "| says OpenCode:", page.includes("OpenCode"))
console.log("preview:", page.slice(0, 200))
process.exit(empty || failed || dsh > 0 ? 1 : 0)
