import { readFileSync, readdirSync } from "node:fs"

// Every `rpcCall("...")` the vendored client makes must have a handler in the
// installed package. Handlers are spread across lib/*.js, and three of the
// "missing" names live in dedicated modules (baizhi-rpc, modelscope-rpc,
// qiniu-rpc, opencode-rpc, sync-rpc) rather than the main switch, so scan all.
const client = readFileSync("vendor/jet-hub.js", "utf8")
const libDir = "node_modules/dsh-providers-hub/lib"

const called = new Set<string>()
for (const m of client.matchAll(/rpcCall\(\s*["']([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)["']/g)) called.add(m[1])
// Object keys like `"network.yaml": "network.yaml"` are labels, not RPC names.
// Skip anything whose suffix is a file extension.
const FILE_SUFFIX = /\.(ya?ml|json|js|mjs|cjs|ts|css|md|txt|log|db|toml|ini)$/i
for (const m of client.matchAll(/["']([a-z][a-zA-Z0-9]*\.[a-zA-Z0-9]+)["']\s*:/g)) {
  if (!FILE_SUFFIX.test(m[1])) called.add(m[1])
}

const handled = new Set<string>()
for (const file of readdirSync(libDir).filter((n) => n.endsWith(".js"))) {
  const text = readFileSync(`${libDir}/${file}`, "utf8")
  for (const m of text.matchAll(/case '([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)':/g)) handled.add(m[1])
  for (const m of text.matchAll(/method === '([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)'/g)) handled.add(m[1])
}

const missing = [...called].filter((x) => !handled.has(x)).sort()
console.log("client rpc methods:", called.size)
console.log("server handlers:", handled.size)
console.log("unhandled:", missing.length, missing.join(", ") || "(none)")
