import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"

// The GUI talks to the server over HTTP, not the CLI, so probe the real path:
// a POST with a large JSON body to the plugin RPC endpoint.

const state = JSON.parse(readFileSync("C:/Users/DR/.local/state/opencode/service.json", "utf8")) as {
  url?: string
  password?: string
  port?: number
}
const base = state.url ?? (state.port ? `http://127.0.0.1:${state.port}` : undefined)
console.log("service:", base, "has password:", Boolean(state.password))

if (!base) process.exit(1)

async function call(method: string, payload: unknown) {
  const res = await fetch(`${base}/api/rpc/mcp-connector`, { method: "POST" }).catch(() => undefined)
  return res
}

// Find the RPC route the desktop uses.
const routes = ["rpc.call", "rpc", "plugin.rpc"]
for (const route of routes) {
  const res = await fetch(`${base}/api/${route}?rpcID=providers-hub&method=call`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(state.password ? { authorization: `Bearer ${state.password}` } : {}),
    },
    body: JSON.stringify({ input: { method: "provider.getOrder", payload: {} } }),
  }).catch((error) => ({ status: 0, text: async () => String(error) }) as Response)

  const text = typeof (res as Response).text === "function" ? await (res as Response).text() : ""
  console.log(route, (res as Response).status, text.slice(0, 120))
}
