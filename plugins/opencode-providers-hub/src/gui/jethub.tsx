import * as React from "react"
import * as ReactDOM from "react-dom"
import { createRoot, type Root } from "react-dom/client"
import vendor from "../../vendor/jet-hub.js?raw"
import * as primitives from "./primitives.ts"
import { installFilePicker } from "./jethub-install.ts"
import { installLabelTranslation } from "./labels.ts"

/**
 * Compatibility host for the vendored Jet Hub client.
 *
 * The vendored file is the real `lib/client/jet-hub.js` from dsh-codearts-auth.
 * It is not reimplemented here, only loaded: this module supplies the DSH
 * client runtime surface it expects (`window.__ModuleLoader__`, `ctx.slots`,
 * `ctx.connection.rpc.call`, plus a few optional services) and renders the slot
 * the upstream client already registers:
 *
 *   slot `main`, key `jet-hub` -> JetHubMainPanel -> JetHubPage
 *
 * Every page, dialog, login form and RPC call therefore comes from the original
 * implementation.
 */

type SlotRegistration = {
  name: string
  key?: string
  id?: string
  order?: number
  label?: () => string
  inject?: () => Record<string, unknown>
  component: React.ComponentType<Record<string, unknown>>
}

type HubModule = {
  name?: string
  inject?: string[]
  apply?: (ctx: unknown) => void
}

const registrations: SlotRegistration[] = []
let applied = false
let vendorModule: Record<string, unknown> | undefined

const externals: Record<string, unknown> = {
  react: React,
  "react-dom": ReactDOM,
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

function loadVendor(): HubModule {
  const target = globalThis as unknown as {
    window?: unknown
    __ModuleLoader__?: {
      load: (entry: { id: string; factory: (require: (id: string) => unknown) => HubModule }) => void
    }
  }

  // The bundle is written for a browser window and touches `window` at load.
  if (target.window === undefined) target.window = target
  const previous = target.__ModuleLoader__
  let loaded: HubModule | undefined

  target.__ModuleLoader__ = {
    load(entry) {
      loaded = entry.factory((id) => {
        const value = externals[id]
        if (value === undefined) throw new Error(`vendored Jet Hub client requested unknown module: ${id}`)
        return value
      })
    },
  }

  try {
    new Function(vendor)()
  } finally {
    if (previous === undefined) delete target.__ModuleLoader__
    else target.__ModuleLoader__ = previous
  }

  if (!loaded) throw new Error("vendored Jet Hub client did not register")
  vendorModule = loaded as unknown as Record<string, unknown>
  return loaded
}

function createContext(
  rpcCall: (method: string, payload: unknown, signal?: unknown) => Promise<unknown>,
  resolveModel?: () => { provider: string; model: string } | undefined,
) {  const noop = () => {}

  // `useSyncExternalStore` compares snapshots with Object.is. Handing back a new
  // `{ current }` object on every call makes React think the store changed
  // forever ("Maximum update depth exceeded"), so the snapshot is memoized on
  // the model identity and only replaced when that changes.
  let lastKey = "\u0000"
  let lastSnapshot: unknown = { current: null }

  // `subscribe` must also be stable: a new function identity on every render
  // makes React unsubscribe and resubscribe forever, which shows up as
  // "Maximum update depth exceeded" (React error #185) in the minified build.
  const subscribe = () => noop

  const store = {
    getSnapshot() {
      const model = resolveModel?.()
      const key = model ? `${model.provider}|${model.model}` : ""
      if (key !== lastKey) {
        lastKey = key
        lastSnapshot = model ? { current: { provider: model.provider, model: model.model } } : { current: null }
      }
      return lastSnapshot
    },
    subscribe,
  }

  const directory = { store, load: async () => {} }

  const slots = {
    register(options: Omit<SlotRegistration, "component">, component: SlotRegistration["component"]) {
      registrations.push({ ...options, component })
      return noop
    },
    inject(_name: string, callback: () => unknown) {
      callback()
      return noop
    },
  }

  const connection = {
    rpc: {
      call(_mount: string, _endpoint: string, body: { method: string; payload: unknown }, signal?: unknown) {
        return rpcCall(body.method, body.payload, signal)
      },
    },
    fetch: { register: noop },
  }

  return {
    slots,
    connection,
    effect(fn: () => unknown) {
      fn()
      return noop
    },
    inject(_deps: string[], callback: (scope: Record<string, unknown>) => unknown) {
      callback({})
      return noop
    },
    get() {
      return undefined
    },
    modelDirectories: {
      // Same object every call: React stores it in state (`setDirectory`), and a
      // fresh identity per call would re-render the badge forever.
      directoryFor() {
        return directory
      },
    },
    sessions: {},
    remote: {},
    logger: { info: noop, warn: noop, error: noop },
  }
}

function bootstrap(
  rpcCall: (method: string, payload: unknown, signal?: unknown) => Promise<unknown>,
  resolveModel?: () => { provider: string; model: string } | undefined,
) {
  if (!applied) {
    const module = loadVendor()
    module.apply?.(createContext(rpcCall, resolveModel))
    applied = true
  }

  return (
    registrations.find((entry) => entry.name === "main" && entry.key === "jet-hub") ??
    registrations.find((entry) => entry.name === "settings.section")
  )
}

export function mountJetHub(
  element: HTMLElement,
  rpc: (method: string, payload: unknown) => Promise<unknown>,
  picker?: { pick(options?: { extensions?: readonly string[]; title?: string }): Promise<readonly string[]> },
  readText?: (path: string) => Promise<string>,
  resolveModel?: () => { provider: string; model: string } | undefined,
) {
  let root: Root | undefined
  let uninstall = () => {}

  try {
    const entry = bootstrap(rpc, resolveModel)
    if (!entry) {
      element.textContent = "Jet Hub client registered no usable slot."
      return () => {}
    }

    root = createRoot(element)
    root.render(React.createElement(entry.component, entry.inject?.() ?? {}))
    uninstall = chainUninstall(installCompat(), installLabelTranslation(element))
    if (picker && readText) uninstall = chainUninstall(uninstall, installFilePicker(picker, readText))
    console.log(`[providers-hub] Jet Hub mounted (${registrations.length} slots)`)
  } catch (error) {
    console.error("[providers-hub] Jet Hub mount failed", error)
    element.textContent = `Jet Hub 加载失败：${error instanceof Error ? error.message : String(error)}`
    return () => {}
  }

  return () => {
    uninstall()
    root?.unmount()
    root = undefined
  }
}

function chainUninstall(a: () => void, b: () => void): () => void {
  return () => {
    a()
    b()
  }
}

/**
 * The upstream usage badge the vendored client registered into DSH's
 * `conversation.input.right` slot.
 *
 * OpenCode has no such slot, but the component is the original one — it draws
 * the credit popover, per-account balances, check-in and rotation controls. We
 * mount that component instead of reimplementing any of it.
 */
export function usageBadgeRegistration() {
  return registrations.find((entry) => entry.name === "conversation.input.right")
}

/**
 * Mount the upstream Token 用量 panel as an overlay.
 *
 * `TokenLedgerPanel` is a `position: fixed` dialog that only needs `rpcCall` and
 * `onClose`, so it can be rendered directly over the conversation instead of
 * navigating to the settings page. Everything inside — the day histogram, the
 * per-channel breakdown, the request table, export — is upstream.
 */
export function mountTokenLedger(
  element: HTMLElement,
  rpc: (method: string, payload: unknown) => Promise<unknown>,
  onClose: () => void,
): () => void {
  bootstrap(rpc)
  const module = vendorModule?.TokenLedgerPanel as React.ComponentType<Record<string, unknown>> | undefined
  if (!module) {
    element.textContent = "上游未导出 Token 用量面板"
    return () => {}
  }

  // `TokenLedgerPanel` is a `position: fixed` overlay. Rendered inside the
  // bottom strip it would be positioned relative to the nearest transformed
  // ancestor and could be clipped, so it gets its own host on `document.body`.
  const host = document.createElement("div")
  host.className = "ph-ledger-host"
  document.body.appendChild(host)

  const root = createRoot(host)
  root.render(React.createElement(module, { rpcCall: rpc, onClose } as never))

  // Same wording pass as the settings page: the ledger footer still says
  // "重启 DSH 后清空", which is not the app the user is running.
  const stop = installLabelTranslation(host)

  return () => {
    stop()
    root.unmount()
    host.remove()
  }
}

/**
 * Mount the upstream usage badge into `element`.
 *
 * The vendored client already built the full prop set for this component in its
 * slot registration (`inject(sessionId)`): rpcCall, the model directory reader,
 * rotation, badge reads, check-in, claim and the preference writers. Calling
 * that same `inject` is the whole integration — the popover, the account list
 * and every button inside it stay upstream code.
 */
export function mountUsageBadge(
  element: HTMLElement,
  rpc: (method: string, payload: unknown) => Promise<unknown>,
  sessionId: string,
  resolveModel: () => { provider: string; model: string } | undefined,
): () => void {
  // The badge renders before the settings page is ever opened, so apply the
  // upstream client here — and pass the model resolver. Without it the model
  // directory always reports no current provider, the badge returns null, and
  // the slot collapses to zero height.
  bootstrap(rpc, resolveModel)

  const entry = usageBadgeRegistration()
  if (!entry) {
    element.textContent = "上游未注册用量徽标"
    return () => {}
  }

  const inject = entry.inject as unknown as ((sessionId: string) => Record<string, unknown>) | undefined
  const props = { ...(inject?.(sessionId) ?? {}) }
  const root = createRoot(element)
  root.render(React.createElement(entry.component as never, props as never))
  return () => root.unmount()
}

/**
 * The upstream page expects a few window-level helpers the OpenCode renderer
 * does not provide. They are additive and removed on unmount.
 */
function installCompat(): () => void {
  const w = window as unknown as Record<string, unknown>
  const patched: string[] = []

  if (typeof w.matchMedia !== "function") {
    w.matchMedia = () => ({
      matches: false,
      media: "",
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })
    patched.push("matchMedia")
  }

  return () => {
    for (const key of patched) delete w[key]
  }
}
