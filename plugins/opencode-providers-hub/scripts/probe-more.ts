import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function hub(method: string, payload: unknown = {}) {
  const data = JSON.stringify({ input: { method, payload } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  const out = (r.stdout ?? "").trim()
  try {
    const parsed = JSON.parse(out) as { output?: { result?: { result?: unknown } } }
    return parsed.output?.result?.result
  } catch {
    return out.slice(0, 400)
  }
}

const probes: [string, unknown][] = [
  ["usage.autoCheckin", {}],
  ["nativeSearch.getEnabled", {}],
  ["sessionBalance.getEnabled", {}],
  ["panelEntry.get", {}],
  ["usage.badge", {}],
  ["aggregate.expiryOrder", {}],
  ["aggregate.activeProvider", {}],
  ["usage.tokenLedgerHistory", {}],
]

for (const [method, payload] of probes) {
  console.log(`=== ${method} ===`)
  console.log(JSON.stringify(hub(method, payload)).slice(0, 500))
}
