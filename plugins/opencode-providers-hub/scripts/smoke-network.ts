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

const current = hub("network.settings.get")
const value = current?.value ?? {}
console.log("current keys:", Object.keys(value).join(", "))

// Re-submit what the panel already has, which is the shape previewGlobal expects.
const preview = hub("network.settings.previewGlobal", {
  defaults: value.defaults ?? {},
  channels: value.channels ?? {},
  noProxy: value.noProxy ?? [],
})
console.log("previewGlobal:", preview?.ok === false ? "FAIL " + preview.error?.message : "OK")
