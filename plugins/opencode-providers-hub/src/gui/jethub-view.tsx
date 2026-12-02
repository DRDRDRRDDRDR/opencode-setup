import { onCleanup, onMount } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { hub } from "./client.ts"
import { installDownloadBridge } from "./download.ts"
import { mountJetHub } from "./jethub.tsx"
import { ProvidersHubRpc } from "../rpc.ts"

/**
 * Renders the original Jet Hub UI inside OpenCode's settings page.
 *
 * Solid owns the mount point; React renders the vendored upstream tree into it.
 * The RPC bridge is the plugin's own `call` method, so the original client talks
 * to the original `/api/jet-hub` handler through the compatibility host.
 */
export function JetHubView() {
  const ctx = usePlugin<typeof definition>()
  let host: HTMLDivElement | undefined

  onMount(() => {
    if (!host) return

    const rpc = ctx.client.rpc(ProvidersHubRpc)
    const readFile = async (path: string): Promise<string> => {
      const response = (await rpc.readFile({ path })) as { result?: { text?: string }; text?: string }
      const text = response?.result?.text ?? response?.text
      if (typeof text !== "string") throw new Error("读取备份文件失败")
      return text
    }

    // `hub()` unwraps the GUI client's `{ output }` / `{ result }` shapes down to
    // the hub's `{ ok, value }` envelope. Handing the upstream client a raw
    // envelope makes every list read `undefined` — the panel then looks empty
    // and the token ledger claims there is no history while the data is there.
    const dispose = mountJetHub(
      host,
      (method, payload) => hub(ctx, method, payload),
      ctx.desktop,
      readFile,
      // The upstream usage badge reads the active provider from the session's
      // model directory, and it only knows bare channel ids (`trae`), while
      // OpenCode registers them as `hub-trae`. Strip that prefix so
      // `supportsCreditBalance` recognises the route.
      () => {
        const model = ctx.screen.current()?.composer.model()
        if (!model) return undefined
        return {
          provider: model.providerID.replace(/^hub-/, ""),
          model: model.modelID,
        }
      },
    )

    const stopDownloads = installDownloadBridge((file) => ctx.system.save(file))

    onCleanup(() => {
      stopDownloads()
      dispose()
    })
  })

  return <div ref={(element) => (host = element)} class="ph-jethub" />
}
