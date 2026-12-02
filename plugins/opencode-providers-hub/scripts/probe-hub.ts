import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function hub(method: string, payload: unknown = {}) {
  const data = JSON.stringify({ input: { method, payload } })
  const result = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  const out = (result.stdout ?? "").trim()
  try {
    const parsed = JSON.parse(out) as { output?: { result?: { result?: { value?: unknown } } } }
    return parsed.output?.result?.result?.value
  } catch {
    return out.slice(0, 800)
  }
}

const order = hub("provider.getOrder", {}) as { order: string[] }
console.log("order", order.order.length)

const status = hub("provider.status", { providers: order.order }) as { providers?: unknown[] }
console.log("status keys", status && Object.keys(status))
console.log(JSON.stringify(status, null, 1).slice(0, 900))

const credits = hub("credits.status", { provider: "trae" })
console.log("credits", JSON.stringify(credits).slice(0, 600))
