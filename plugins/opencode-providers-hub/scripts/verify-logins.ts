import { Window } from "happy-dom"
import { createElement } from "react"
import { readFileSync } from "node:fs"

/**
 * Click every provider and its add-account control, then report which login
 * surface appears. Provider rows and the add control are found by their real
 * class names (`dim-jh-provider`, the icon button next to the channel header).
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
g.FileReader = class {
  result: string | null = null
  onload: (() => void) | null = null
  onerror: ((e?: unknown) => void) | null = null
  readAsText(file: { text(): Promise<string> }) {
    void file.text().then((t) => {
      this.result = t
      this.onload?.()
    })
  }
}
window.document.body.innerHTML = '<div id="root"></div>'

const vendor = readFileSync("vendor/jet-hub.js", "utf8")
const primitives = await import("../src/gui/primitives.ts")
const ReactDOM = await import("react-dom/client")
const externals: Record<string, unknown> = {
  react: await import("react"),
  "react-dom": await import("react-dom"),
  "@deepseek-ai/dsh-client-ui-primitives": primitives,
}

const providers = ["codearts", "buddy", "workbuddy", "lobsterai", "qoder", "qodercn", "trae", "loomy", "raccoon", "minimax", "zcode", "gemini", "accio", "magicrew", "astudio", "autoclaw", "codely", "opencode", "modelscope", "qiniu", "monkeycode", "baizhi", "cline", "officeace", "marvis", "today"]

// Rail rows carry the Chinese display name, not the provider id.
const ROW_NAME: Record<string, string> = {
  qodercn: "qoder (中国",
  baizhi: "百智",
  officeace: "officeace",
}

const noop = () => {}
const created: string[] = []
const rpc = async (_m: string, _e: string, body: any) => {
  const method = body?.method
  const payload = body?.payload ?? {}
  if (method === "provider.getOrder") return { ok: true, value: { order: providers } }
  if (method === "provider.status") return { ok: true, value: { statuses: Object.fromEntries(providers.map((p) => [p, { models: { total: 1, disabled: 0 }, accounts: { total: 0, enabled: 0 }, closed: false }])) } }
  if (method === "account.list") return { ok: true, value: { accounts: [] } }
  if (method === "panelEntry.get") return { ok: true, value: { entry: "sidebar" } }
  if (method === "loginPreferences.getEnabled") return { ok: true, value: { enabled: true } }
  if (method === "credits.status") return { ok: true, value: { accounts: [] } }
  if (method === "account.create") {
    created.push(payload.provider)
    // Fail fast: the modal still opens first, which is what we are checking.
    return { ok: false, error: { message: "test-environment: login cancelled" } }
  }
  return { ok: true, value: {} }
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
  modelDirectories: { directoryFor: () => ({ store: { getSnapshot: () => ({ current: null }), subscribe: () => () => {} }, load: async () => {} }) },
  sessions: {},
  remote: {},
  logger: { info: noop, warn: noop, error: noop },
})

const main = regs.find((r) => r.name === "main" && r.key === "jet-hub")!
const root = ReactDOM.createRoot(window.document.getElementById("root")!)
root.render(createElement(main.component, main.inject?.() ?? {}))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
await sleep(2000)

const text = () => (window.document.body.textContent ?? "").replace(/\s+/g, " ")
const buttons = () => [...window.document.querySelectorAll("button")]

const results: { provider: string; opened: boolean; kind: string }[] = []

for (const provider of providers) {
  const needle = ROW_NAME[provider] ?? provider
  const row = buttons().find((b) => b.className.includes("dim-jh-provider") && (b.textContent ?? "").toLowerCase().includes(needle))
  if (!row) {
    results.push({ provider, opened: false, kind: "row missing" })
    continue
  }
  ;(row as any).click()
  await sleep(600)

  // The add-account control is the icon button whose title mentions 新建账号.
  const add = buttons().find((b) => /新建账号|添加账号/.test(b.getAttribute?.("title") ?? "") || /新建账号|添加账号/.test(b.getAttribute?.("aria-label") ?? ""))
  if (!add) {
    results.push({ provider, opened: false, kind: "add control missing" })
    continue
  }

  const before = created.length
  ;(add as any).click()
  await sleep(900)

  const page = text()
  const modalKind =
    ["粘贴 Cookie", "API Key", "验证码", "扫码", "手机号", "浏览器登录", "授权"].find((k) => page.includes(k)) ??
    (window.document.querySelector(".dim-jh-modalOverlay") ? "modal" : "")

  // Two legitimate shapes: a form modal, or a direct authorization hand-off
  // (account.create) that opens the provider's browser sign-in.
  const handedOff = created.length > before
  const kind = modalKind || (handedOff ? "直接授权（account.create）" : "")
  results.push({ provider, opened: Boolean(kind), kind })

  const cancel = buttons().find((b) => ["取消", "关闭"].includes((b.textContent ?? "").trim()))
  ;(cancel as any)?.click()
  await sleep(300)
}

let ok = 0
for (const r of results) {
  if (r.opened) ok++
  console.log(`${r.opened ? "OK  " : "FAIL"} ${r.provider.padEnd(12)} ${r.kind}`)
}
console.log(`\n${ok}/${results.length} providers opened a login surface`)
console.log("account.create calls:", created.length)
process.exit(0)
