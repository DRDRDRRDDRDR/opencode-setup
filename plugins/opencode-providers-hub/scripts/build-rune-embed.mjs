/**
 * Builds the static browser assets the Rune GUI embeds into its isolated web surface.
 *
 * The original Jet Hub interface is a React application (`vendor/jet-hub.js`).
 * Psychoscript has no DOM, so the Rune plugin mounts the original client inside
 * `ui.embed` with an inlined React runtime and a small host bridge.
 *
 * Outputs:
 *   rune/embed-runtime.js  module.exports = "<minified React/ReactDOM IIFE>"
 *   rune/embed-bundle.js   module.exports = "<transformed vendor client>"
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"

const root = resolve(import.meta.dirname, "..")
const runeDir = join(root, "rune")
const temp = mkdtempSync(join(tmpdir(), "providers-hub-rune-"))

const entry = join(root, "scripts", "_runtime-entry.mjs")
writeFileSync(
  entry,
  [
    'import * as React from "react";',
    'import * as ReactDOM from "react-dom";',
    'import * as ReactDOMClient from "react-dom/client";',
    'globalThis.__JH_RUNTIME__ = {',
    "  react: React,",
    '  "react-dom": ReactDOM,',
    '  "react-dom/client": ReactDOMClient,',
    "};",
    "",
  ].join("\n"),
)

const outFile = join(temp, "react-runtime.js")
const built = spawnSync(
  process.platform === "win32" ? "bun.exe" : "bun",
  ["build", entry, "--format=iife", "--minify", "--define", 'process.env.NODE_ENV="production"', "--outfile", outFile],
  { cwd: root, encoding: "utf8" },
)
rmSync(entry, { force: true })
if (built.status !== 0 || !existsSync(outFile)) {
  console.error(built.stdout)
  console.error(built.stderr)
  rmSync(temp, { recursive: true, force: true })
  process.exit(1)
}

const runtime = readFileSync(outFile, "utf8")
rmSync(temp, { recursive: true, force: true })

// The vendor client calls the browser's synchronous confirm()/alert() and
// window.open(). Inside the embed they are replaced with asynchronous host
// dialogs and an external-browser request; every call site sits in an async
// function or a promise callback, so the await is valid.
let vendor = readFileSync(join(root, "vendor", "jet-hub.js"), "utf8")
let replaced = 0
const swap = (pattern, replacement) => {
  vendor = vendor.replace(pattern, () => {
    replaced += 1
    return replacement
  })
}
for (const [pattern, replacement] of [
  [/window\.confirm\(/g, "await window.__jhConfirm("],
  [/(?<![\w.$])confirm\(/g, "await window.__jhConfirm("],
  [/window\.alert\(/g, "await window.__jhAlert("],
  [/(?<![\w.$])alert\(/g, "await window.__jhAlert("],
  [/window\.open\(/g, "window.__jhOpen("],
]) {
  swap(pattern, replacement)
}
if (/window\.confirm\(|window\.alert\(|window\.open\(|(?<![\w.$])confirm\(|(?<![\w.$])alert\(/.test(vendor)) {
  console.error("unconverted dialog call remains in vendor client")
  process.exit(1)
}

const write = (name, value) => writeFileSync(join(runeDir, name), `module.exports = ${JSON.stringify(value)}\n`, "utf8")
write("embed-runtime.js", runtime)
write("embed-bundle.js", vendor)
console.log(`runtime ${runtime.length} chars, vendor ${vendor.length} chars, ${replaced} dialog sites bridged`)
