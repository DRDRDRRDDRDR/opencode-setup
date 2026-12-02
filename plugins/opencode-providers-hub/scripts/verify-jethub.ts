import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import * as ReactDOM from "react-dom"
import * as primitives from "../src/gui/primitives.ts"

/**
 * Loads the vendored Jet Hub client outside OpenCode and checks that the
 * upstream bundle still boots, registers its slots, and renders its main page.
 *
 * This is the regression test for the compatibility layer: if upstream changes
 * a slot name or needs another runtime service, this fails before shipping.
 */

const vendor = readFileSync("vendor/jet-hub.js", "utf8")

// The upstream bundle is written for a browser window; give it one before the
// script runs so `window.__ModuleLoader__` exists.
const g = globalThis as unknown as { window?: unknown; document?: unknown }
g.window = g
if (!g.document) {
  const head = {
    appendChild() {},
    querySelector: () => null,
    removeChild() {},
  }
  g.document = {
    createElement: () => ({
      style: {},
      dataset: {},
      setAttribute() {},
      appendChild() {},
      remove() {},
      textContent: "",
    }),
    head,
    body: null,
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  }
}

const registrations: { name: string; key?: string; id?: string; component: unknown; inject?: () => unknown }[] = []
const rpcCalls: string[] = []

const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": ReactDOM,
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

let loaded: { apply?: (ctx: unknown) => void; inject?: string[]; name?: string } | undefined
const target = globalThis as unknown as { __ModuleLoader__?: { load: (e: unknown) => void } }
target.__ModuleLoader__ = {
  load(entry: { factory: (require: (id: string) => unknown) => unknown }) {
    loaded = entry.factory((id) => {
      const value = externals[id]
      if (value === undefined) throw new Error(`unknown external: ${id}`)
      return value
    }) as never
  },
}

new Function(vendor)()

if (!loaded) throw new Error("vendored bundle did not call __ModuleLoader__.load")
if (typeof loaded.apply !== "function") throw new Error("vendored bundle has no apply()")

const noop = () => {}
const rpcCall = async (method: string) => {
  rpcCalls.push(method)
  if (method === "provider.getOrder") return { order: ["buddy", "trae"] }
  if (method === "provider.status") return { statuses: {} }
  if (method === "account.list") return { accounts: [] }
  if (method === "panelEntry.get") return { entry: "sidebar" }
  return {}
}

const ctx = {
  slots: {
    register(options: { name: string; key?: string; id?: string }, component: unknown) {
      registrations.push({ ...options, component })
      return noop
    },
    inject(_name: string, callback: () => unknown) {
      callback()
      return noop
    },
  },
  connection: {
    rpc: { call: (_m: string, _e: string, body: { method: string; payload: unknown }) => rpcCall(body.method) },
    fetch: { register: noop },
  },
  effect(fn: () => unknown) {
    fn()
    return noop
  },
  inject(_deps: string[], callback: (scope: object) => unknown) {
    callback({})
    return noop
  },
  get() {
    return undefined
  },
  modelDirectories: {
    directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }) }, load: async () => {} }),
  },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
}

loaded.apply(ctx)

console.log("slots registered:", registrations.map((r) => `${r.name}${r.key ? `#${r.key}` : r.id ? `#${r.id}` : ""}`).join(", "))

const main = registrations.find((r) => r.name === "main" && r.key === "jet-hub")
if (!main) throw new Error("upstream client did not register the jet-hub main slot")

const props = (main.inject?.() ?? {}) as Record<string, unknown>
const html = renderToString(createElement(main.component as never, props))

console.log("rendered html length:", html.length)
console.log("has provider tabs:", html.includes("dim-jh"))
console.log("rpc calls during render:", [...new Set(rpcCalls)].join(", ") || "(none yet)")

console.log('has 聚合:', html.includes('聚合'))
console.log('has 备份:', html.includes('备份'))
console.log('has 网关:', html.includes('网关'))
