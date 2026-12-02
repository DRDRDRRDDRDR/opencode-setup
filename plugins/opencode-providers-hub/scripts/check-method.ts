import { readFileSync } from "node:fs"

const latest = readFileSync("C:/Users/DR/AppData/Local/Temp/opencode/hub-latest/package/lib/jet-hub-rpc.js", "utf8")
const current = readFileSync("node_modules/dsh-codearts-auth/lib/jet-hub-rpc.js", "utf8")

const methods = ["baizhi.setApiKey", "modelscope.setApiKey", "qiniu.setApiKey", "opencode.rotateFingerprint"]
for (const method of methods) {
  console.log(method, "| latest:", latest.includes(method), "| 2.21:", current.includes(method))
}
