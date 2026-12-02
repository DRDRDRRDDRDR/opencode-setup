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
    return { raw: (r.stdout ?? "").slice(0, 200) }
  }
}

const order = hub("provider.getOrder")
console.log("order", JSON.stringify(order))
console.log("status", JSON.stringify(hub("provider.status", { providers: order.value?.order ?? [] })).slice(0, 900))
console.log("active", JSON.stringify(hub("aggregate.activeProvider")))
console.log("expiry", JSON.stringify(hub("aggregate.expiryOrder")).slice(0, 600))
