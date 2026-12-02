import { readFileSync } from "node:fs"

const t = readFileSync("vendor/jet-hub.js", "utf8")
for (const needle of ["从备份文件导入账号", "恢复", "备份", "input.type", 'type: "file"']) {
  const i = t.indexOf(needle)
  console.log(needle, "->", i)
  if (i > 0 && needle === "从备份文件导入账号") console.log(t.slice(i - 300, i + 200).replace(/\s+/g, " "))
}

const fileInputs = [...t.matchAll(/type: "file"/g)].length
console.log('type: "file" occurrences:', fileInputs)

const backupTab = [...t.matchAll(/备份/g)].length
console.log("备份 occurrences:", backupTab)
