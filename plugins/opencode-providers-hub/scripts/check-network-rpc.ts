import { readFileSync } from "node:fs"

const lib = "node_modules/dsh-providers-hub/lib"
const files = ["network-settings-rpc.js", "network-probe-rpc.js"]

for (const file of files) {
  const text = readFileSync(`${lib}/${file}`, "utf8")
  const exported = [...text.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1])
  console.log(file, "exports:", exported.join(", "))
  const calls = [...text.matchAll(/method === '([^']+)'/g)].map((m) => m[1])
  console.log("  matches:", calls.join(", ") || "(none)")
}

// How the hub decides to route network methods.
const hub = readFileSync(`${lib}/jet-hub-rpc.js`, "utf8")
for (const name of ["handleNetworkSettingsRpc", "handleNetworkProbeRpc"]) {
  const idx = hub.indexOf(name + "(")
  console.log(name, "call site:", idx >= 0 ? hub.slice(Math.max(0, idx - 160), idx + 120).replace(/\n/g, " ") : "not called")
}
