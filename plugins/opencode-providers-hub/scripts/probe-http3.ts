import { readFileSync } from "node:fs"

const state = JSON.parse(readFileSync("C:/Users/DR/.local/state/opencode/service.json", "utf8")) as {
  url: string
  password?: string
}

const base = state.url
const auth = Buffer.from(`opencode:${state.password ?? ""}`).toString("base64")

async function tryPath(path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Basic ${auth}` },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  return `${res.status} ${text.slice(0, 160)}`
}

const input = { input: { method: "provider.getOrder", payload: {} } }
for (const path of [
  "/api/rpc/providers-hub/call",
  "/api/rpc.call/providers-hub/call",
  "/api/plugin-rpc/providers-hub/call",
  "/rpc/providers-hub/call",
]) {
  console.log(path, "->", await tryPath(path, input))
}

// Also ask the CLI what path it uses, by pointing it at the same server.
console.log("cli:", (await import("node:child_process")).spawnSync(
  "C:\\Users\\DR\\.bun\\bin\\opencode.exe",
  ["api", "post", "/api/rpc/providers-hub/call", "--data", JSON.stringify(input)],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
).stdout?.slice(0, 200))
