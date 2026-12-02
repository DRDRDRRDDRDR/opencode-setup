/**
 * Replace the vendored importer's hidden `<input type="file">` click with the
 * host's native picker.
 *
 * The bundle reads a backup through `input.click()` on a `display:none` input.
 * A renderer without a user gesture refuses to open the system dialog for that
 * call, so 恢复 looked dead. `ctx.desktop.pick` is OpenCode's own dialog; it
 * returns paths, which are then read through the plugin's `readFile` RPC.
 *
 * Only this one flow is intercepted: the upstream handler and the RPC behind it
 * stay untouched.
 */
export function installFilePicker(
  picker: { pick(options?: { extensions?: readonly string[]; title?: string }): Promise<readonly string[]> },
  readText: (path: string) => Promise<string>,
): () => void {
  if (!picker || typeof picker.pick !== "function") return () => {}

  const seen = new WeakSet<HTMLInputElement>()
  const handle = (input: HTMLInputElement) => {
    if (seen.has(input)) return
    seen.add(input)

    input.addEventListener(
      "click",
      (event) => {
        event.preventDefault()
        event.stopImmediatePropagation()
        void (async () => {
          const [file] = (await picker.pick({ extensions: ["json"], title: "选择 Jet Hub 备份文件" })) ?? []
          if (!file) return
          const text = await readText(file)
          // Hand the upstream onChange a real File, so the bundle parses it
          // exactly as it would a picked file.
          const name = file.split(/[\\/]/).pop() ?? "backup.json"
          const picked = new File([text], name, { type: "application/json" })
          const transfer = new DataTransfer()
          transfer.items.add(picked)
          Object.defineProperty(input, "files", { value: transfer.files, configurable: true })
          input.dispatchEvent(new Event("change", { bubbles: true }))
        })().catch((error) => console.error("[providers-hub] backup pick failed", error))
      },
      true,
    )
  }

  const scan = () => {
    for (const input of document.querySelectorAll<HTMLInputElement>('input[type="file"]')) handle(input)
  }
  scan()

  const observer = new MutationObserver(scan)
  observer.observe(document.body, { childList: true, subtree: true })

  return () => observer.disconnect()
}
