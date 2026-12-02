import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function hub(method: string, payload: unknown = {}) {
  const data = JSON.stringify({ input: { method, payload } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  const raw = (r.stdout ?? "").trim()
  try {
    return JSON.parse(raw).output.result.result
  } catch {
    return { ok: false, error: { message: raw.slice(0, 300) } }
  }
}

// 1. Does export still produce a payload the importer can read back?
const exported = hub("backup.export")
console.log("export ok:", exported?.ok)
const payload = exported?.value?.payload
console.log("payload format:", payload?.format, "version:", payload?.version)
console.log("accounts in payload:", Array.isArray(payload?.accounts) ? payload.accounts.length : "missing")
console.log("credentials in payload:", payload?.credentials ? Object.keys(payload.credentials).length : "missing")

// 2. Does import accept the round-tripped payload? Merge mode with an empty
//    selection must be rejected by the handler, which proves the path is alive
//    without touching stored accounts.
const empty = { ...payload, accounts: [], credentials: {} }
const merge = hub("backup.import", { payload: empty, mode: "merge" })
console.log("import(empty, merge):", JSON.stringify(merge).slice(0, 400))

// 3. An invalid payload should also come back as a structured error.
const invalid = hub("backup.import", { payload: { nope: true }, mode: "merge" })
console.log("import(invalid):", JSON.stringify(invalid).slice(0, 400))
