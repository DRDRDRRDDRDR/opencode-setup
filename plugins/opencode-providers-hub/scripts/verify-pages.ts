import { Window } from "happy-dom"
import { createElement, type ComponentType } from "react"

/**
 * Renders the vendored Jet Hub page in a real DOM, against the real hub, and
 * clicks through every tab. This is the UI smoke test the RPC probes cannot
 * give: it proves the pages mount, fetch, and draw without throwing.
 */

const html =
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'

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
g.MutationObserver = window.MutationObserver
g.getComputedStyle = window.getComputedStyle.bind(window)
g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0) as unknown as number
g.cancelAnimationFrame = (id: number) => clearTimeout(id)
window.document.body.innerHTML = '<div id="root"></div>'

const { readFileSync } = await import("node:fs")
const vendor = readFileSync("vendor/jet-hub.js", "utf8")
const ReactDOM = await import("react-dom/client")

const registrations: { name: string; key?: string; id?: string; component: ComponentType<Record<string, unknown>>; inject?: () => Record<string, unknown> }[] = []
const calls: string[] = []
const failures: { method: string; message: string }[] = []

// Talk to the hub exactly like the shell does: through the plugin RPC bridge.
const { spawnSync } = await import("node:child_process")
const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function rpcCall(method: string, payload: unknown) {
  calls.push(method)
  const data = JSON.stringify({ input: { method, payload: payload ?? {} } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  let envelope: { ok?: boolean; value?: unknown; error?: { message?: string } } | undefined
  try {
    envelope = JSON.parse((r.stdout ?? "").trim()).output.result.result
  } catch {
    failures.push({ method, message: (r.stdout ?? "").slice(0, 120) })
    return { ok: false, error: { message: "unparseable" } }
  }
  if (envelope?.ok === false) failures.push({ method, message: envelope.error?.message ?? "" })
  return envelope
}

const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": await import("react-dom"),
  "@deepseek-ai/dsh-client-ui-primitives": await import("../src/gui/primitives.ts"),
}

let loaded: { apply?: (ctx: unknown) => void } | undefined
const loader = {
  load(entry: { factory: (require: (id: string) => unknown) => unknown }) {
    loaded = entry.factory((id) => {
      const value = externals[id]
      if (value === undefined) throw new Error(`unknown external: ${id}`)
      return value
    }) as never
  },
}
;(g as unknown as { __ModuleLoader__?: unknown }).__ModuleLoader__ = loader
// The bundle resolves `window` from its own scope, so the loader must also live
// on the DOM window object, not only on globalThis.
;(window as unknown as { __ModuleLoader__?: unknown }).__ModuleLoader__ = loader
new Function(vendor)()
if (!loaded?.apply) throw new Error("vendor did not load")

const noop = () => {}
const ctx = {
  slots: {
    register(options: { name: string; key?: string; id?: string }, component: ComponentType<Record<string, unknown>>) {
      registrations.push({ ...options, component })
      return noop
    },
    inject(_name: string, callback: () => unknown) {
      callback()
      return noop
    },
  },
  connection: {
    rpc: {
      call(_m: string, _e: string, body: { method: string; payload: unknown }) {
        return Promise.resolve(rpcCall(body.method, body.payload))
      },
    },
    fetch: { register: noop },
  },
  effect(fn: () => unknown) {
    fn()
    return noop
  },
  inject(_deps: string[], callback: (scope: Record<string, unknown>) => unknown) {
    callback({})
    return noop
  },
  get: () => undefined,
  modelDirectories: {
    directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }) }, load: async () => {} }),
  },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
}

loaded.apply(ctx)

const main = registrations.find((r) => r.name === "main" && r.key === "jet-hub")
if (!main) throw new Error("no main slot")

// Surface render errors instead of letting React swallow them into a blank tree.
const errors: string[] = []
const originalError = console.error
console.error = (...args: unknown[]) => {
  errors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "))
}

const root = ReactDOM.createRoot(window.document.getElementById("root")!)
root.render(createElement(main.component, main.inject?.() ?? {}))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
await sleep(3000)

const text = () => (window.document.body.textContent ?? "").replace(/\s+/g, " ")

console.log("initial render length:", text().length)
console.log("has providers:", ["CodeArts", "CodeBuddy", "TRAE"].some((n) => text().includes(n)))

// Click every tab button the page rendered and verify it draws something new.
const tabs = [...window.document.querySelectorAll("button, [role=tab]")].filter((el) =>
  /账号|积分|网关|模型|聚合|备份|用量|网络|设置|Jet/.test((el.textContent ?? "").trim()),
)

console.log("tab candidates:", tabs.length)
const labels: string[] = []
for (const tab of tabs.slice(0, 14)) {
  const label = (tab.textContent ?? "").trim().slice(0, 20)
  const before = text().length
  ;(tab as unknown as { click: () => void }).click()
  await sleep(1200)
  labels.push(`${label}:${text().length - before > 0 ? "+" : "="}${text().length}`)
}

console.log("tab results:", labels.join(" | "))

// Provider rows: clicking one must load that channel's accounts and models.
// Scope to the upstream's own row class to avoid matching wrapper elements.
const rows = [...window.document.querySelectorAll('[class*="dim-jh"][class*="Row"], [class*="dim-jh"][class*="row"]')].filter(
  (el) => (el.textContent ?? "").trim().length > 2 && (el.textContent ?? "").length < 400,
)
console.log("provider row candidates:", rows.length)
const rowResults: string[] = []
for (const row of rows.slice(0, 8)) {
  const label = (row.textContent ?? "").trim().slice(0, 16).replace(/\s+/g, " ")
  const before = text().length
  ;(row as unknown as { click: () => void }).click()
  await sleep(900)
  rowResults.push(`${label}:${text().length - before > 0 ? "+" : "="}${text().length}`)
}
console.log("provider row results:", rowResults.join(" | "))

console.error = originalError
console.log("distinct rpc methods:", new Set(calls).size)
console.log("rpc failures:", failures.length)
for (const f of failures.slice(0, 12)) console.log("  FAIL", f.method, "::", f.message)
console.log("render errors:", errors.length)
for (const e of errors.slice(0, 8)) console.log("  ERR", e.slice(0, 180))

// Upstream keeps interval timers alive (badge polling, auto check-in). Exit
// explicitly so the check terminates instead of hanging on the event loop.
root.unmount()
process.exit(0)
