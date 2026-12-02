/**
 * Download bridge for the vendored client.
 *
 * The upstream export buttons (`导出历史`, `导出明细`) build a CSV and hand it to
 * a synthetic `<a download>` click — the browser way. Inside the OpenCode
 * desktop window that click has no user gesture behind it and no download
 * shelf, so it can silently do nothing.
 *
 * This listens for exactly that pattern (an anchor with `download` and a
 * `blob:` URL), stops it, and routes the file through the host's own save
 * dialog (`ctx.system.save`), which is the documented OpenCode way to write a
 * file the user chose a place for. The CSV content and its name still come from
 * upstream; only the delivery changes. A real download is left alone when the
 * host cannot save.
 */

const BLOB_PREFIX = "blob:"

type Saver = (file: { name: string; content: string }) => Promise<boolean>

export function installDownloadBridge(save: Saver): () => void {
  const onClick = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const anchor = target.closest("a[download]") as HTMLAnchorElement | null
    if (!anchor) return

    const href = anchor.getAttribute("href") ?? ""
    if (!href.startsWith(BLOB_PREFIX)) return

    const name = anchor.getAttribute("download") || "export.csv"

    // Take over: the synthetic click would otherwise be a no-op here.
    event.preventDefault()
    event.stopPropagation()

    void (async () => {
      try {
        const response = await fetch(href)
        const bytes = await response.arrayBuffer()
        // `TextDecoder` drops a leading BOM by default. The upstream CSV starts
        // with one on purpose (Excel misreads UTF-8 without it), so keep it.
        const content = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)
        await save({ name, content })
      } catch (cause) {
        console.error("[providers-hub] saving the exported CSV failed", cause)
      }
    })()
  }

  // Capture phase: the vendored code clicks the anchor directly, and React's
  // synthetic events never see it.
  document.addEventListener("click", onClick, true)
  return () => document.removeEventListener("click", onClick, true)
}
