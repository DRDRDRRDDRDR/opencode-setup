import { readFileSync } from "node:fs"

const t = readFileSync("vendor/jet-hub.js", "utf8")
// Find the settings sections list to learn how the backup page is reached.
const i = t.indexOf("备份与恢复")
console.log("backup section at", i)
console.log(t.slice(i - 1800, i + 300).replace(/\s+/g, " ").slice(-1400))
