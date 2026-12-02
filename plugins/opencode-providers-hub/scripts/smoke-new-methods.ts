import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function hub(method: string, payload: unknown = {}) {
  const data = JSON.stringify({ input: { method, payload } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  try {
    return JSON.parse((r.stdout ?? "").trim()).output.result.result
  } catch {
    return { ok: false, error: { message: (r.stdout ?? "").slice(0, 160) } }
  }
}

const probes: [string, unknown][] = [
  ["provider.getOrder", {}],
  ["gateway.getEnabled", {}],
  ["credits.balances", { provider: "trae" }],
  ["resume.getState", {}],
  ["strictManualOrder.getEnabled", { provider: "trae" }],
  ["reasoningDefault.getEnabled", {}],
  ["panelEntry.get", {}],
  ["promotion.candidates", {}],
  ["loginPreferences.getEnabled", {}],
  ["sync.preview", {}],
]

let pass = 0
for (const [method, payload] of probes) {
  const value = hub(method, payload)
  const ok = value?.ok !== false
  if (ok) pass++
  console.log(`${ok ? "OK  " : "FAIL"} ${method}${ok ? "" : " :: " + (value?.error?.message ?? "")}`)
}
console.log(`${pass}/${probes.length} passed`)
