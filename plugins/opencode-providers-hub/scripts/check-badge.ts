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
    return null
  }
}

const active = hub("aggregate.activeProvider")
console.log("active:", JSON.stringify(active))

const provider = active?.value?.provider
const badge = hub("usage.badge", { provider })
console.log("badge:", JSON.stringify(badge).slice(0, 1200))

const balances = hub("credits.balances", { provider })
const accounts = balances?.value?.accounts ?? []
console.log(
  "balances:",
  accounts.map((a: any) => `${a.nickname}=${Math.round(a.balance?.total ?? 0)}`).join(", ") || "(none)",
)
