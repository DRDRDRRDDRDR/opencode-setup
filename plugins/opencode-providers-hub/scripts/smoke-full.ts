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
    return { ok: false, error: { message: (r.stdout ?? "").slice(0, 120) } }
  }
}

// Read-only surface across every area the panel touches.
const probes: [string, unknown][] = [
  ["provider.getOrder", {}],
  ["provider.status", {}],
  ["account.list", { provider: "trae" }],
  ["credits.status", { provider: "trae" }],
  ["credits.balances", { provider: "trae" }],
  ["gateway.getEnabled", {}],
  ["model.list", { provider: "trae" }],
  ["aggregate.activeProvider", {}],
  ["aggregate.expiryOrder", {}],
  ["aggregate.catalog", {}],
  ["usage.autoCheckin", {}],
  ["usage.badge", { provider: "trae" }],
  ["usage.tokenLedgerHistory", {}],
  ["nativeSearch.getEnabled", {}],
  ["sessionBalance.getEnabled", {}],
  ["panelEntry.get", {}],
  ["backup.status", {}],
  ["resume.getState", {}],
  ["strictManualOrder.getEnabled", { provider: "trae" }],
  ["reasoningDefault.getEnabled", {}],
  ["loginPreferences.getEnabled", {}],
  ["promotion.candidates", {}],
  ["sync.preview", {}],
  ["network.get", {}],
  ["minimax.getXff", {}],
  ["officeace.status", {}],
  ["onboarding.status", {}],
  ["cline.quota", { provider: "cline" }],
]

let pass = 0
const failures: string[] = []
for (const [method, payload] of probes) {
  const value = hub(method, payload)
  if (value?.ok !== false) pass++
  else failures.push(`${method} :: ${value?.error?.message ?? ""}`)
}

console.log(`read-only: ${pass}/${probes.length}`)
for (const line of failures) console.log("  FAIL", line)
