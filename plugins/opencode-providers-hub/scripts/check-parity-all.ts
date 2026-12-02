import { readdirSync, readFileSync } from "node:fs"

// Inventory of what the vendored client can call vs what this host serves.
// Handlers are spread over several modules (jet-hub-rpc, opencode-rpc,
// sync-rpc, baizhi-rpc, modelscope-rpc, qiniu-rpc, network-*), so scan all.
const client = readFileSync("vendor/jet-hub.js", "utf8")
const libDir = "node_modules/dsh-providers-hub/lib"

const called = new Set<string>()
for (const m of client.matchAll(/rpcCall\(\s*["']([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)["']/g)) called.add(m[1])
for (const m of client.matchAll(/["']([a-z][a-zA-Z0-9]*\.[a-zA-Z0-9]+)["']\s*:/g)) called.add(m[1])

const handled = new Set<string>()
for (const file of readdirSync(libDir).filter((name) => name.endsWith(".js"))) {
  const text = readFileSync(`${libDir}/${file}`, "utf8")
  for (const m of text.matchAll(/case '([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)':/g)) handled.add(m[1])
  for (const m of text.matchAll(/method === '([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)'/g)) handled.add(m[1])
}

const missing = [...called].filter((x) => !handled.has(x)).sort()
console.log("client rpc methods:", called.size)
console.log("server handlers:", handled.size)
console.log("unhandled:", missing.length)
for (const m of missing) console.log("  -", m)
