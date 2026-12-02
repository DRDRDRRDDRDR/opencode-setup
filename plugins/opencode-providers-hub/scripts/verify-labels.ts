import { Window } from "happy-dom"
import { createElement } from "react"
import { readFileSync } from "node:fs"

/**
 * The vendored client's user-facing text must read as OpenCode.
 *
 * Two parts:
 *  1. The pass itself: text nodes, `title`/`aria-label`, and text React adds
 *     later are rewritten; env vars (`DSH_OPENAI_GATEWAY_PORT`) are not.
 *  2. The real page: mount upstream `main#jet-hub`, run the pass, and count any
 *     bare "DSH" left in rendered text or attributes.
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
window.document.body.innerHTML = '<div id="one"></div><div id="two"></div><div id="root"></div>'

const { installLabelTranslation } = await import("../src/gui/labels.ts")

// ---- part 1: the pass on its own ----
const one = window.document.getElementById("one")!
one.innerHTML =
  '<p title="重启 DSH 后清空">完全退出并重新打开 DSH 后再试</p><code>DSH_OPENAI_GATEWAY_PORT=1234</code><p class="late"></p>'
const stop1 = installLabelTranslation(one)
one.querySelector(".late")!.textContent = "宿主仍在运行旧代码，请重启 DSH"
await new Promise((r) => setTimeout(r, 300))
const oneText = one.textContent ?? ""
const title = one.querySelector("p")!.getAttribute("title") ?? ""
const envKept = oneText.includes("DSH_OPENAI_GATEWAY_PORT")
const passOk = !/\bDSH\b/.test(oneText) && !/\bDSH\b/.test(title) && envKept
console.log("pass: text clean:", !/\bDSH\b/.test(oneText), "| title clean:", !/\bDSH\b/.test(title), "| env kept:", envKept)
stop1()

// ---- part 2: the real settings page ----
const vendor = readFileSync("vendor/jet-hub.js", "utf8")
const primitives = await import("../src/gui/primitives.ts")
const ReactDOM = await import("react-dom/client")
const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": await import("react-dom"),
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

const noop = () => {}
const rpc = async (method: string) => {
  if (method === "provider.getOrder") return { order: ["trae", "loomy"] }
  if (method === "provider.status") return { statuses: {} }
  if (method === "panelEntry.get") return { entry: "sidebar" }
  return {}
}

const regs: any[] = []
let loaded: any
const loader = { load(e: any) { loaded = e.factory((id: string) => externals[id]) } }
;(g as any).__ModuleLoader__ = loader
;(window as any).__ModuleLoader__ = loader
new Function(vendor)()
loaded.apply({
  slots: { register(o: any, c: any) { regs.push({ ...o, component: c }); return noop }, inject(_n: string, cb: () => unknown) { cb(); return noop } },
  connection: { rpc: { call: rpc }, fetch: { register: noop } },
  effect(fn: () => unknown) { fn(); return noop },
  inject(_d: string[], cb: (s: object) => unknown) { cb({}); return noop },
  get: () => undefined,
  modelDirectories: { directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }), subscribe: noop }, load: async () => {} }) },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
})

const entry = regs.find((r) => r.name === "main" && r.key === "jet-hub")!
const root2 = window.document.getElementById("root")!
ReactDOM.createRoot(root2).render(createElement(entry.component, entry.inject?.() ?? {}))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
await sleep(2000)

const rawText = (root2.textContent ?? "").match(/\bDSH\b/g)?.length ?? 0
const stop2 = installLabelTranslation(root2)
await sleep(400)
const text = (root2.textContent ?? "").match(/\bDSH\b/g)?.length ?? 0
const attrText = [...root2.querySelectorAll("*")]
  .flatMap((el) => ["title", "aria-label", "placeholder"].map((n) => el.getAttribute(n) ?? ""))
  .join(" ")
const attrs = attrText.match(/\bDSH\b/g)?.length ?? 0
const openCodeHits = (root2.textContent ?? "").match(/OpenCode/g)?.length ?? 0
console.log("real page: bare DSH before:", rawText, "| after:", text, "| in attributes:", attrs, "| OpenCode mentions:", openCodeHits)
stop2()
process.exit(passOk && text === 0 && attrs === 0 && openCodeHits > 0 ? 0 : 1)
