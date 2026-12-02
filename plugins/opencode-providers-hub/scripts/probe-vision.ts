import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function call(method: string, input: unknown = {}) {
  const data = JSON.stringify({ input })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", `method=${method}`, "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  return (r.stdout ?? "").trim()
}

const models = JSON.parse(call("visionModels"))
const list = models.output?.models ?? []
console.log("vision models", list.length)
console.log(list.slice(0, 5).map((m: any) => `${m.provider}/${m.id}`).join("\n"))

console.log("set ->", call("visionSet", { enabled: true, model: "buddy/glm-5.3-flash" }).slice(0, 300))
