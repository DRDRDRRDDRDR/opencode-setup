import { readFileSync } from "node:fs"

// The strip must be registered into the bottom slot, not the composer.
const bundle = readFileSync("dist/gui-experimental.cjs", "utf8")

const checks: [string, boolean][] = [
  ['registers window.bottom slot', bundle.includes("window.bottom")],
  ['renders the strip', bundle.includes("ph-strip")],
  ['reads credits.balances', bundle.includes("credits.balances")],
  ['reads aggregate.activeProvider', bundle.includes("aggregate.activeProvider")],
  ['has a poller', /setInterval/.test(bundle)],
]

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) failed++
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`)
}
process.exit(failed === 0 ? 0 : 1)
