import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { Slot, usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { hub, describeError } from "./client.ts"
import { installDownloadBridge } from "./download.ts"
import { mountTokenLedger } from "./jethub.tsx"

/**
 * Bottom status strip.
 *
 * The row is a compact per-channel credit readout. Clicking it opens the
 * upstream Token 用量 panel as an overlay — the same component DSH shows, mounted
 * directly instead of navigating to the settings page.
 */

type Context = ReturnType<typeof usePlugin<typeof definition>>

type Account = { accountId: string; nickname?: string; balance?: { total?: number } }
type ProviderUsage = { id: string; name: string; total: number }

const PROVIDER_LABEL: Record<string, string> = {
  codearts: "CodeArts",
  buddy: "CodeBuddy",
  workbuddy: "WorkBuddy",
  lobsterai: "LobsterAI",
  qoder: "Qoder",
  qodercn: "Qoder CN",
  trae: "TRAE",
  loomy: "Loomy",
  raccoon: "Raccoon",
  minimax: "MiniMax",
  minimaxintl: "MiniMax INTL",
  zcode: "ZCode",
  officeace: "OfficeAce",
  cline: "Cline",
  gemini: "Gemini",
  accio: "Accio",
  aggregate: "聚合",
  "jet-hub-auto": "自动",
  opencode: "OpenCode",
}

const [items, setItems] = createSignal<ProviderUsage[]>([])
const [active, setActive] = createSignal<string>()
const [error, setError] = createSignal<string>()
const [loaded, setLoaded] = createSignal(false)

const POLL_MS = 60_000

function compact(total: number): string {
  if (total >= 10000) return `${Math.round(total / 1000)}k`
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k`
  return `${Math.round(total)}`
}

async function read(ctx: Context) {
  try {
    const order = (await hub(ctx, "provider.getOrder")) as { order?: string[] }
    const providers = order?.order ?? []
    const current = (await hub(ctx, "aggregate.activeProvider")) as { provider?: string }
    setActive(current?.provider)

    const rows: ProviderUsage[] = []
    for (const provider of providers) {
      try {
        const balances = (await hub(ctx, "credits.balances", { provider })) as { accounts?: Account[] }
        const accounts = balances?.accounts ?? []
        if (accounts.length === 0) continue
        const total = accounts.reduce((sum, account) => sum + (account.balance?.total ?? 0), 0)
        rows.push({ id: provider, name: PROVIDER_LABEL[provider] ?? provider, total })
      } catch {
        // A closed or unsupported channel contributes nothing.
      }
    }

    rows.sort((a, b) => b.total - a.total)
    setItems(rows)
    setError(undefined)
    setLoaded(true)
  } catch (cause) {
    setError(describeError(cause))
  }
}

function StatusStrip() {
  const ctx = usePlugin<typeof definition>()
  const [open, setOpen] = createSignal(false)
  let poller: ReturnType<typeof setInterval> | undefined
  let kick: ReturnType<typeof setTimeout> | undefined

  onMount(() => {
    let attempt = 0
    const tick = async () => {
      await read(ctx)
      attempt++
      if (!loaded() && attempt < 12) kick = setTimeout(() => void tick(), 2500)
    }
    void tick()
    poller = setInterval(() => void read(ctx), POLL_MS)
  })

  onCleanup(() => {
    if (poller !== undefined) clearInterval(poller)
    if (kick !== undefined) clearTimeout(kick)
  })

  return (
    <>
      <div class="ph-strip" onClick={() => setOpen(true)}>
        <Show when={loaded()} fallback={<span class="ph-strip-muted">Providers Hub 读取中…</span>}>
          <Show when={error()}>
            <span class="ph-strip-error">{error()}</span>
          </Show>
          <Show when={items().length > 0} fallback={<span class="ph-strip-muted">Providers Hub 暂无积分数据</span>}>
            {items().map((item) => (
              <span class="ph-strip-item" data-active={item.id === active()}>
                <span class="ph-strip-name">{item.name}</span>
                <span class="ph-strip-value">{compact(item.total)}</span>
              </span>
            ))}
          </Show>
        </Show>
      </div>

      <Show when={open()}>
        <LedgerOverlay onClose={() => setOpen(false)} />
      </Show>
    </>
  )
}

/** Mounts the upstream Token 用量 panel as an overlay, without leaving the page. */
function LedgerOverlay(props: { readonly onClose: () => void }) {
  const ctx = usePlugin<typeof definition>()
  let host: HTMLDivElement | undefined

  onMount(() => {
    if (!host) return

    // Reuse `hub()`: it already normalizes the GUI client's `{ output }` shape.
    // The badge RPC bridge must unwrap the same way, or the ledger receives
    // `undefined` and renders "还没有任何请求记录" while the data is present.
    const dispose = mountTokenLedger(host, (method, payload) => hub(ctx, method, payload), props.onClose)

    // 导出历史 / 导出明细 build a CSV and click a blob anchor; in this window that
    // click is inert, so route it through the host's save dialog instead.
    const stopDownloads = installDownloadBridge((file) => ctx.system.save(file))

    onCleanup(() => {
      stopDownloads()
      dispose()
    })
  })

  return <div ref={(element) => (host = element)} class="ph-ledger" />
}

export function registerStatusStrip(ctx: Context) {
  ctx.add(Slot, { at: "window.bottom", order: 100, render: () => <StatusStrip /> })
}
