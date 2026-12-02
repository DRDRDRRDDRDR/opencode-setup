import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function probe(kb: number) {
  const body = JSON.stringify({ input: { method: "provider.getOrder", payload: { blob: "x".repeat(kb * 1024) } } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", body],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  )
  const out = (r.stdout ?? "").trim()
  const err = (r.stderr ?? "").trim()
  return { ok: out.includes('"ok":true'), out: out.slice(0, 160), err: err.slice(0, 160), status: r.status }
}

for (const kb of [10, 15, 20, 25, 30, 35, 40, 60]) {
  const res = probe(kb)
  console.log(`${kb}KB -> ${res.ok ? "ok" : `FAIL(status=${res.status}) ${res.out || res.err}`}`)
}
