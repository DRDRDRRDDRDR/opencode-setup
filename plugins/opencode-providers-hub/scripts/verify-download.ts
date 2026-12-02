import { Window } from "happy-dom"

/**
 * The export buttons must write a file through the host, not a blob anchor.
 *
 * The vendored client builds the CSV and clicks a hidden `<a download href="blob:…">`.
 * In the desktop window that click is inert. This checks the bridge catches that
 * exact click, prevents it, and forwards the real CSV text and name to the saver.
 */

const window = new Window({ url: "http://localhost/" })
const g = globalThis as unknown as Record<string, unknown>
g.window = window
g.document = window.document
g.Element = window.Element
g.Node = window.Node
g.Event = window.Event
g.MouseEvent = window.MouseEvent
g.Blob = window.Blob
g.URL = window.URL
g.fetch = async (url: string) => {
  // happy-dom's URL.createObjectURL keeps the blob; the bridge re-reads it.
  const blob = (window.URL as any).__blobs?.get?.(url)
  return new window.Response(blob ?? new window.Blob([""]))
}

const { installDownloadBridge } = await import("../src/gui/download.ts")

const saved: { name: string; content: string }[] = []
const stop = installDownloadBridge(async (file) => {
  saved.push(file)
  return true
})

// Exactly what upstream does: build a blob, click a detached anchor, remove it.
const csv = "\uFEFF日期,请求数\r\n2026-12-03,24302"
const blob = new window.Blob([csv], { type: "text/csv;charset=utf-8" })
const url = window.URL.createObjectURL(blob)
;(window.URL as any).__blobs = (window.URL as any).__blobs ?? new Map()
;(window.URL as any).__blobs.set(url, blob)

const anchor = window.document.createElement("a")
anchor.href = url
anchor.download = "token-usage-history.csv"
window.document.body.appendChild(anchor)
anchor.click()
anchor.remove()

await new Promise((r) => setTimeout(r, 200))
stop()

const hit = saved[0]
console.log("saved files:", saved.length, "| name:", hit?.name)
console.log("content kept BOM:", hit?.content.startsWith("\uFEFF") ?? false)
console.log("content has row:", hit?.content.includes("2026-12-03,24302") ?? false)
process.exit(hit && hit.name === "token-usage-history.csv" && hit.content.includes("2026-12-03,24302") ? 0 : 1)
