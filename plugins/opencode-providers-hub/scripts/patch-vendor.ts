import { readFileSync, writeFileSync } from "node:fs"

/**
 * Expose upstream components the plugin needs to mount outside DSH's slot
 * system. Idempotent: it only adds names that are missing.
 */

const path = "vendor/jet-hub.js"
let text = readFileSync(path, "utf8")

const wanted = ["UsageBadge", "providerLabel", "TokenLedgerPanel"]
const missing = wanted.filter((name) => !text.includes(`${name}: () => ${name}`))

if (missing.length === 0) {
  console.log("already patched:", wanted.join(", "))
  process.exit(0)
}

const anchor = text.match(/__export\(client_exports, \{\n([\s\S]*?)\n\}\);/)
if (!anchor) {
  console.error("export block not found")
  process.exit(1)
}

const lines = anchor[1]
  .split("\n")
  .map((line) => line.replace(/,$/, ""))
  .filter(Boolean)

for (const name of missing) lines.push(`  ${name}: () => ${name}`)

const rebuilt = `__export(client_exports, {\n${lines.join(",\n")}\n});`
text = text.replace(anchor[0], rebuilt)
writeFileSync(path, text)

console.log("added:", missing.join(", "))
