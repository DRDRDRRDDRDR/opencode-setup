import { execSync } from "node:child_process"
import { mkdirSync, readFileSync, readdirSync } from "node:fs"

// Compare the installed (2.21) handler with the current upstream package so a
// missing method is a decision, not an accident.
const dir = "C:\\Users\\DR\\AppData\\Local\\Temp\\opencode\\hub-latest"
mkdirSync(dir, { recursive: true })

execSync(`cmd /c npm pack dsh-providers-hub --pack-destination "${dir}" 2>&1`, { stdio: "inherit" })

const tarball = readdirSync(dir).find((name) => name.endsWith(".tgz"))
if (!tarball) throw new Error("no tarball")

execSync(`cmd /c tar -xzf "${dir}\\${tarball}" -C "${dir}" 2>&1`, { stdio: "inherit" })

const latest = readFileSync(`${dir}\\package\\lib\\jet-hub-rpc.js`, "utf8")
const current = readFileSync("node_modules/dsh-codearts-auth/lib/jet-hub-rpc.js", "utf8")

const cases = (text: string) => new Set([...text.matchAll(/case '([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)':/g)].map((m) => m[1]))
const a = cases(current)
const b = cases(latest)

console.log("2.21 cases:", a.size, "| latest cases:", b.size)
console.log("only in latest:", [...b].filter((m) => !a.has(m)).sort().join(", ") || "(none)")
console.log("only in 2.21:", [...a].filter((m) => !b.has(m)).sort().join(", ") || "(none)")
