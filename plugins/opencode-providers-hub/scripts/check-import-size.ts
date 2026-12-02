import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function raw(method: string, payload: unknown) {
  const body = JSON.stringify({ input: { method, payload } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", body],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  )
  return { size: body.length, out: (r.stdout ?? "").trim().slice(0, 200), err: (r.stderr ?? "").trim().slice(0, 200) }
}

// The import request carries the whole backup file, which for 28 accounts is
// hundreds of kilobytes. Probe the transport with growing dummy payloads to see
// where it breaks, without touching stored accounts.
for (const kb of [10, 100, 300, 800, 1500]) {
  const junk = "x".repeat(kb * 1024)
  const res = raw("provider.getOrder", { blob: junk })
  const ok = res.out.includes('"ok":true')
  console.log(`${kb}KB ->`, ok ? "ok" : `FAIL ${res.out || res.err}`)
}

// Same shape as a real backup: the payload nests under `payload`.
const exported = spawnSync(
  CLI,
  ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", JSON.stringify({ input: { method: "backup.export", payload: {} } })],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
)
const parsed = JSON.parse(exported.stdout.trim())
const backup = parsed.output.result.result.value.payload
const realSize = JSON.stringify({ input: { method: "backup.import", payload: { payload: backup, mode: "merge" } } }).length
console.log("real import request bytes:", realSize)

// Merge importing the same accounts should skip every one of them.
const res = raw("backup.import", { payload: backup, mode: "merge" })
console.log("import(same accounts, merge):", res.out)
