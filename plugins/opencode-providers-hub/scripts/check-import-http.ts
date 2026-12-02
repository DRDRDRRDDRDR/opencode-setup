import { readFileSync } from "node:fs"

const state = JSON.parse(readFileSync("C:/Users/DR/.local/state/opencode/service.json", "utf8")) as {
  url: string
  password?: string
}
const base = state.url
const auth = Buffer.from(`opencode:${state.password ?? ""}`).toString("base64")

async function call(method: string, payload: unknown) {
  const body = JSON.stringify({ input: { method, payload } })
  const res = await fetch(`${base}/api/rpc/providers-hub/call`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Basic ${auth}` },
    body,
  })
  const text = await res.text()
  let result: any
  try {
    result = JSON.parse(text).output?.result?.result
  } catch {
    result = { ok: false, error: { message: text.slice(0, 300) } }
  }
  return { requestBytes: body.length, status: res.status, result }
}

// 1. Export a real backup.
const exported = await call("backup.export", {})
const payload = exported.result?.value?.payload
console.log("export:", exported.status, "accounts:", payload?.accounts?.length, "bytes:", JSON.stringify(payload).length)

// 2. Import it back in merge mode. Every account already exists, so every one
//    must be skipped — this proves the whole request path works at full size.
const merged = await call("backup.import", { payload, mode: "merge" })
console.log("merge request bytes:", merged.requestBytes)
console.log("merge:", merged.status, JSON.stringify(merged.result?.value ?? merged.result?.error).slice(0, 300))
