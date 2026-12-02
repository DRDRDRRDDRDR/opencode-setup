import { readFileSync } from "node:fs"

const state = JSON.parse(readFileSync("C:/Users/DR/.local/state/opencode/service.json", "utf8")) as {
  url: string
  password?: string
}

const base = state.url || `http://127.0.0.1:${(state as any).port}`
const headers = {
  "content-type": "application/json",
  authorization: `Bearer ${state.password ?? ""}`,
}

const res = await fetch(`${base}/openapi.json`, { headers })
console.log("openapi:", res.status)
if (res.ok) {
  const doc = (await res.json()) as { paths?: Record<string, unknown> }
  const keys = Object.keys(doc.paths ?? {}).filter((path) => /rpc/i.test(path))
  console.log(keys.join("\n") || "(no rpc paths)")
}
