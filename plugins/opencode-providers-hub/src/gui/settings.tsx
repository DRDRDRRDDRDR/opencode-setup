import { createMemo, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { formatRelative, formatTime, hub } from "./client.ts"
import { ProvidersHubRpc } from "../rpc.ts"
import { JetHubView } from "./jethub-view.tsx"

type ProviderStatus = {
  models: { total: number; disabled: number }
  accounts: { total: number; enabled: number }
  closed: boolean
}

type Account = {
  id: string
  provider: string
  nickname?: string
  enabled: boolean
  credentialRef: string
  refreshable: boolean
  createdAt: number
  expiresAt?: number
  modelRateLimits?: Record<string, number>
}

type Gateway = {
  enabled: boolean
  running: boolean
  allowLan: boolean
  blockedByEnv: boolean
  address?: { host: string; port: number }
  apiKey?: { value: string }
  models?: { id: string; provider: string; model: string; name?: string }[]
  lastError?: string | null
}

type ModelInfo = { id: string; name: string; disabled: boolean; dead: boolean }

const PROVIDER_NAMES: Record<string, string> = {
  codearts: "CodeArts",
  buddy: "CodeBuddy",
  workbuddy: "WorkBuddy",
  lobsterai: "LobsterAI",
  qoder: "Qoder",
  qodercn: "Qoder 中国版",
  trae: "TRAE",
  loomy: "Loomy",
  raccoon: "Raccoon",
  minimax: "MiniMax",
  minimaxintl: "MiniMax 国际版",
  zcode: "ZCode",
  officeace: "OfficeAce",
  cline: "Cline",
  gemini: "Gemini",
  accio: "Accio",
  aggregate: "聚合路由",
  "jet-hub-auto": "自动选号",
  opencode: "OpenCode",
}

const providerName = (id: string) => PROVIDER_NAMES[id] ?? id

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function SettingsView(props: { readonly highlight?: string }) {
  const [tab, setTab] = createSignal(props.highlight ?? "jethub")

  return (
    <div class="ph-root">
      <header class="ph-header">
        <div>
          <h2>Providers Hub</h2>
          <p>原版 Jet Hub 界面；识图为 OpenCode 侧补充。</p>
        </div>
      </header>

      <nav class="ph-tabs">
        <For each={[
          ["jethub", "Jet Hub"],
          ["vision", "识图"],
          ["accounts", "账号（兼容视图）"],
        ] as const}>
          {([id, label]) => (
            <button class="ph-tab" data-active={tab() === id} onClick={() => setTab(id)}>
              {label}
            </button>
          )}
        </For>
      </nav>

      <Switch>
        <Match when={tab() === "jethub"}>
          <JetHubView />
        </Match>
        <Match when={tab() === "vision"}>
          <VisionTab />
        </Match>
        <Match when={tab() === "accounts"}>
          <LegacyTab />
        </Match>
      </Switch>
    </div>
  )
}

/** Secondary view kept for quick account checks when the upstream page is loading. */
function LegacyTab() {
  const [tab, setTab] = createSignal("accounts")

  return (
    <div class="ph-root">
      <nav class="ph-tabs">
        <For each={[
          ["accounts", "账号"],
          ["credits", "积分"],
          ["gateway", "网关"],
          ["models", "模型"],
          ["aggregate", "聚合"],
          ["more", "更多"],
          ["backup", "备份"],
        ] as const}>
          {([id, label]) => (
            <button class="ph-tab" data-active={tab() === id} onClick={() => setTab(id)}>
              {label}
            </button>
          )}
        </For>
      </nav>

      <Switch>
        <Match when={tab() === "accounts"}>
          <AccountsTab />
        </Match>
        <Match when={tab() === "credits"}>
          <CreditsTab />
        </Match>
        <Match when={tab() === "gateway"}>
          <GatewayTab />
        </Match>
        <Match when={tab() === "models"}>
          <ModelsTab />
        </Match>
        <Match when={tab() === "aggregate"}>
          <AggregateTab />
        </Match>
        <Match when={tab() === "more"}>
          <MoreTab />
        </Match>
        <Match when={tab() === "backup"}>
          <BackupTab />
        </Match>
      </Switch>
    </div>
  )
}

function AccountsTab() {
  const ctx = usePlugin<typeof definition>()
  const [order, setOrder] = createSignal<string[]>([])
  const [statuses, setStatuses] = createSignal<Record<string, ProviderStatus>>({})
  const [accounts, setAccounts] = createSignal<Record<string, Account[]>>({})
  const [open, setOpen] = createSignal<string>()
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()
  const [login, setLogin] = createSignal<{ provider: string; accountId?: string; text: string; url?: string }>()

  const refresh = async () => {
    setError(undefined)
    try {
      const next = (await hub(ctx, "provider.getOrder")) as { order: string[] }
      setOrder(next.order)
      const status = (await hub(ctx, "provider.status", { providers: next.order })) as {
        statuses: Record<string, ProviderStatus>
      }
      setStatuses(status.statuses)

      const loaded: Record<string, Account[]> = {}
      await Promise.all(
        next.order.map(async (provider) => {
          try {
            const list = (await hub(ctx, "account.list", { provider })) as { accounts: Account[] }
            loaded[provider] = list.accounts
          } catch {
            loaded[provider] = []
          }
        }),
      )
      setAccounts(loaded)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(() => void refresh())

  const reloadProvider = async (provider: string) => {
    const list = (await hub(ctx, "account.list", { provider })) as { accounts: Account[] }
    setAccounts({ ...accounts(), [provider]: list.accounts })
    const status = (await hub(ctx, "provider.status", { providers: [provider] })) as {
      statuses: Record<string, ProviderStatus>
    }
    setStatuses({ ...statuses(), ...status.statuses })
  }

  const action = async (key: string, provider: string, run: () => Promise<unknown>) => {
    setBusy(key)
    setError(undefined)
    try {
      await run()
      await reloadProvider(provider)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(undefined)
    }
  }

  const toggleProvider = (provider: string, enabled: boolean) =>
    action(`provider:${provider}`, provider, () => hub(ctx, "provider.setEnabled", { provider, enabled }))

  const toggleAccount = (account: Account, enabled: boolean) =>
    action(`account:${account.id}`, account.provider, () =>
      hub(ctx, "account.update", { accountId: account.id, patch: { enabled } }),
    )

  const refreshAccount = (account: Account) =>
    action(`refresh:${account.id}`, account.provider, () => hub(ctx, "account.refresh", { accountId: account.id }))

  const testAccount = (account: Account) =>
    action(`test:${account.id}`, account.provider, () => hub(ctx, "account.test", { accountId: account.id }))

  const retestAccount = (account: Account) =>
    action(`retest:${account.id}`, account.provider, () => hub(ctx, "account.retest", { accountId: account.id }))

  const resetAccount = (account: Account) =>
    action(`reset:${account.id}`, account.provider, () => hub(ctx, "account.reset", { accountId: account.id }))

  const retestProvider = (provider: string) =>
    action(`retestAll:${provider}`, provider, () => hub(ctx, "account.retestAll", { provider }))

  const resetProvider = (provider: string) =>
    action(`resetAll:${provider}`, provider, () => hub(ctx, "account.resetAll", { provider }))

  const moveAccount = (provider: string, account: Account, delta: -1 | 1) => {
    const list = accounts()[provider] ?? []
    const index = list.findIndex((item) => item.id === account.id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= list.length) return
    const ordered = [...list]
    const [moved] = ordered.splice(index, 1)
    ordered.splice(target, 0, moved)
    return action(`move:${account.id}`, provider, () =>
      hub(ctx, "account.reorder", { provider, orderedIds: ordered.map((item) => item.id) }),
    )
  }

  const deleteAccount = (account: Account) => {
    if (!confirm(`删除账号 ${account.nickname ?? account.id}？凭据会一起清除。`)) return
    return action(`delete:${account.id}`, account.provider, () => hub(ctx, "account.delete", { accountId: account.id }))
  }

  const startLogin = async (provider: string) => {
    setLogin({ provider, text: "正在向上游申请登录…" })
    try {
      const created = (await hub(ctx, "account.create", { provider, mode: "browser" })) as { accountId?: string }
      const accountId = created.accountId
      if (!accountId) throw new Error("登录流程没有返回账号 id")
      setLogin({ provider, accountId, text: "已创建账号，请在弹出的窗口完成登录…" })

      for (let attempt = 0; attempt < 120; attempt++) {
        await sleep(2500)
        const poll = (await hub(ctx, "login.poll", { accountId, provider })) as {
          done?: boolean
          success?: boolean
          loginUrl?: string
          error?: string
          message?: string
        }

        if (poll.loginUrl) {
          const current = login()
          if (current && current.url !== poll.loginUrl) {
            setLogin({ ...current, url: poll.loginUrl })
            try {
              ctx.system.openExternal(poll.loginUrl)
            } catch {
              // the link stays visible for manual opening
            }
          }
        }

        if (poll.success === false || poll.error) {
          setLogin({ provider, accountId, text: `登录失败：${poll.error ?? "未知原因"}` })
          return
        }
        if (poll.done === true || poll.success === true) {
          setLogin({ provider, accountId, text: "登录成功，账号已保存。" })
          await refresh()
          return
        }
      }
      setLogin({ provider, accountId, text: "等待超时，请关闭后重试。" })
    } catch (cause) {
      setLogin({ provider, text: `登录失败：${cause instanceof Error ? cause.message : String(cause)}` })
    }
  }

  return (
    <div class="ph-section">
      <div class="ph-toolbar">
        <button class="ph-btn" onClick={() => void refresh()}>
          刷新
        </button>
      </div>

      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>

      <For each={order()}>
        {(provider) => {
          const status = () => statuses()[provider]
          const list = () => accounts()[provider] ?? []
          return (
            <section class="ph-provider">
              <div class="ph-provider-head" onClick={() => setOpen(open() === provider ? undefined : provider)}>
                <div class="ph-provider-title">
                  <strong>{providerName(provider)}</strong>
                  <span class="ph-muted">{provider}</span>
                  <Show when={status()}>
                    <span class="ph-badge" data-tone={status()!.closed ? "warn" : "ok"}>
                      {status()!.accounts.enabled}/{status()!.accounts.total} 账号
                    </span>
                    <span class="ph-badge">
                      {status()!.models.total - status()!.models.disabled}/{status()!.models.total} 模型
                    </span>
                  </Show>
                </div>
                <div class="ph-provider-actions" onClick={(event) => event.stopPropagation()}>
                  <button
                    class="ph-btn ph-btn-sm"
                    disabled={busy() === `provider:${provider}`}
                    onClick={() => void toggleProvider(provider, status()?.closed !== false)}
                  >
                    {status()?.closed === false ? "停用渠道" : "启用渠道"}
                  </button>
                  <button class="ph-btn ph-btn-sm" onClick={() => void startLogin(provider)}>
                    添加账号
                  </button>
                  <button
                    class="ph-btn ph-btn-sm"
                    disabled={busy() === `retestAll:${provider}`}
                    onClick={() => void retestProvider(provider)}
                  >
                    重测全部
                  </button>
                  <button
                    class="ph-btn ph-btn-sm"
                    disabled={busy() === `resetAll:${provider}`}
                    onClick={() => void resetProvider(provider)}
                  >
                    重置全部
                  </button>
                  <span class="ph-chevron">{open() === provider ? "▾" : "▸"}</span>
                </div>
              </div>

              <Show when={open() === provider}>
                <div class="ph-accounts">
                  <Show when={list().length > 0} fallback={<p class="ph-muted">还没有账号。</p>}>
                    <For each={list()}>
                      {(account) => (
                        <div class="ph-account">
                          <div class="ph-account-main">
                            <strong>{account.nickname ?? account.id}</strong>
                            <span class="ph-muted">{account.id}</span>
                            <span class="ph-muted" data-tone={account.enabled ? "ok" : "warn"}>
                              {account.enabled ? "已启用" : "已停用"}
                            </span>
                            <Show when={account.expiresAt}>
                              <span class="ph-muted" title={formatTime(account.expiresAt)}>
                                {formatRelative(account.expiresAt)}
                                {account.refreshable ? " · 自动续期" : ""}
                              </span>
                            </Show>
                          </div>
                          <div class="ph-account-actions">
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={list().indexOf(account) === 0}
                              onClick={() => void moveAccount(provider, account, -1)}
                            >
                              ↑
                            </button>
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={list().indexOf(account) === list().length - 1}
                              onClick={() => void moveAccount(provider, account, 1)}
                            >
                              ↓
                            </button>
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={busy() === `account:${account.id}`}
                              onClick={() => void toggleAccount(account, !account.enabled)}
                            >
                              {account.enabled ? "停用" : "启用"}
                            </button>
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={busy() === `refresh:${account.id}`}
                              onClick={() => void refreshAccount(account)}
                            >
                              刷新
                            </button>
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={busy() === `test:${account.id}`}
                              onClick={() => void testAccount(account)}
                            >
                              测试
                            </button>
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={busy() === `retest:${account.id}`}
                              onClick={() => void retestAccount(account)}
                            >
                              重测
                            </button>
                            <button
                              class="ph-btn ph-btn-sm"
                              disabled={busy() === `reset:${account.id}`}
                              onClick={() => void resetAccount(account)}
                            >
                              重置
                            </button>
                            <button class="ph-btn ph-btn-sm ph-danger" onClick={() => void deleteAccount(account)}>
                              删除
                            </button>
                          </div>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              </Show>
            </section>
          )
        }}
      </For>

      <Show when={login()}>
        {(state) => (
          <div class="ph-modal-backdrop" onClick={() => setLogin(undefined)}>
            <div class="ph-modal" onClick={(event) => event.stopPropagation()}>
              <h3>添加账号 · {providerName(state().provider)}</h3>
              <p>{state().text}</p>
              <Show when={state().url}>
                <a class="ph-link" href={state().url} target="_blank" rel="noreferrer">
                  {state().url}
                </a>
              </Show>
              <div class="ph-modal-footer">
                <Show when={state().url}>
                  <button class="ph-btn" onClick={() => ctx.system.openExternal(state().url!)}>
                    打开登录页
                  </button>
                </Show>
                <button class="ph-btn" onClick={() => setLogin(undefined)}>
                  关闭
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}

type BalancePackage = {
  name: string
  unit?: string
  remaining: number
  total: number
  deductionEndTime?: number | string
}

type BalanceAccount = {
  accountId: string
  nickname?: string
  balance?: { total?: number; unit?: string; packages?: BalancePackage[] }
  error?: string
  status?: string
}

function CreditsTab() {
  const ctx = usePlugin<typeof definition>()
  const [order, setOrder] = createSignal<string[]>([])
  const [provider, setProvider] = createSignal<string>()
  const [accounts, setAccounts] = createSignal<BalanceAccount[]>([])
  const [notice, setNotice] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const load = async (id: string) => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const value = (await hub(ctx, "credits.balances", { provider: id, force: true })) as { accounts: BalanceAccount[] }
      setAccounts(value.accounts ?? [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  onMount(async () => {
    try {
      const next = (await hub(ctx, "provider.getOrder")) as { order: string[] }
      setOrder(next.order)
      setProvider(next.order[0])
      if (next.order[0]) await load(next.order[0])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  })

  const claim = async () => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = (await hub(ctx, "credits.claimAll")) as unknown
      setNotice(`领取完成：${JSON.stringify(result).slice(0, 300)}`)
      if (provider()) await load(provider()!)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const expiry = (value: number | string | undefined) => {
    if (!value) return ""
    const time = typeof value === "number" ? value : Date.parse(value)
    return time && !Number.isNaN(time) ? formatRelative(time) : ""
  }

  return (
    <div class="ph-section">
      <div class="ph-toolbar">
        <select
          class="ph-select"
          value={provider()}
          onChange={(event) => {
            setProvider(event.currentTarget.value)
            void load(event.currentTarget.value)
          }}
        >
          <For each={order()}>{(id) => <option value={id}>{providerName(id)}</option>}</For>
        </select>
        <button class="ph-btn" disabled={busy() || !provider()} onClick={() => provider() && void load(provider()!)}>
          刷新积分
        </button>
        <button class="ph-btn" disabled={busy()} onClick={() => void claim()}>
          全部领取 / 签到
        </button>
      </div>

      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>
      <Show when={notice()}>
        <div class="ph-notice">{notice()}</div>
      </Show>

      <For each={accounts()}>
        {(account) => (
          <div class="ph-panel">
            <div class="ph-row">
              <span>{account.nickname ?? account.accountId}</span>
              <strong>{account.balance?.total !== undefined ? `${Math.round(account.balance.total)} 积分` : "—"}</strong>
            </div>
            <Show when={account.error}>
              <div class="ph-error">{account.error}</div>
            </Show>
            <Show when={(account.balance?.packages?.length ?? 0) > 0}>
              <div class="ph-packages">
                <For each={(account.balance?.packages ?? []).slice(0, 6)}>
                  {(item) => (
                    <div class="ph-package">
                      <span>{item.name}</span>
                      <span class="ph-muted">
                        {Math.round(item.remaining)} / {Math.round(item.total)} {item.unit ?? ""}
                      </span>
                      <span class="ph-muted">{expiry(item.deductionEndTime)}</span>
                    </div>
                  )}
                </For>
                <Show when={(account.balance?.packages?.length ?? 0) > 6}>
                  <p class="ph-muted">还有 {(account.balance?.packages?.length ?? 0) - 6} 个套餐…</p>
                </Show>
              </div>
            </Show>
          </div>
        )}
      </For>

      <Show when={!busy() && accounts().length === 0 && !error()}>
        <p class="ph-muted">这个渠道没有可查询的积分账号。</p>
      </Show>
    </div>
  )
}

function BackupTab() {
  const ctx = usePlugin<typeof definition>()
  const [status, setStatus] = createSignal<{ accounts: number; withoutExpiry: number }>()
  const [text, setText] = createSignal("")
  const [mode, setMode] = createSignal<"merge" | "replace">("merge")
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const load = async () => {
    try {
      setStatus((await hub(ctx, "backup.status")) as { accounts: number; withoutExpiry: number })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(() => void load())

  const exportBackup = async () => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const value = (await hub(ctx, "backup.export")) as { payload: unknown; warnings?: string[] }
      const saved = await ctx.system.save({
        name: `jet-hub-backup-${new Date().toISOString().slice(0, 10)}.json`,
        content: JSON.stringify(value.payload, null, 2),
      })
      setNotice(
        saved
          ? `已导出 ${status()?.accounts ?? "?"} 个账号${value.warnings?.length ? `，${value.warnings.length} 条提醒` : ""}。`
          : "已取消保存。",
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const importBackup = async () => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const payload = JSON.parse(text()) as unknown
      const result = (await hub(ctx, "backup.import", { payload, mode: mode() })) as {
        credentialsImported: number
        accountsImported: number
        accountsSkipped?: unknown[]
      }
      setNotice(
        `已导入 ${result.accountsImported} 个账号、${result.credentialsImported} 条凭据${
          result.accountsSkipped?.length ? `，跳过 ${result.accountsSkipped.length} 个已存在账号` : ""
        }。`,
      )
      setText("")
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="ph-section">
      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>
      <Show when={notice()}>
        <div class="ph-notice">{notice()}</div>
      </Show>

      <div class="ph-panel">
        <div class="ph-row">
          <span>账号总数</span>
          <strong>{status()?.accounts ?? "—"}</strong>
        </div>
        <div class="ph-row">
          <span>无过期时间</span>
          <strong>{status()?.withoutExpiry ?? "—"}</strong>
        </div>
        <div class="ph-row">
          <span>导出</span>
          <button class="ph-btn ph-btn-sm" disabled={busy()} onClick={() => void exportBackup()}>
            导出全部账号与凭据
          </button>
        </div>
      </div>

      <div class="ph-panel">
        <div class="ph-row">
          <span>导入方式</span>
          <select class="ph-select" value={mode()} onChange={(event) => setMode(event.currentTarget.value as "merge" | "replace")}>
            <option value="merge">合并（跳过已存在）</option>
            <option value="replace">覆盖</option>
          </select>
        </div>
        <textarea
          class="ph-textarea"
          placeholder="把导出的 JSON 粘贴到这里"
          value={text()}
          onInput={(event) => setText(event.currentTarget.value)}
        />
        <div class="ph-modal-footer">
          <button class="ph-btn" disabled={busy() || text().trim().length === 0} onClick={() => void importBackup()}>
            导入
          </button>
        </div>
      </div>
    </div>
  )
}

function VisionTab() {
  const ctx = usePlugin<typeof definition>()
  const [settings, setSettings] = createSignal<{ enabled: boolean; model: string }>()
  const [models, setModels] = createSignal<{ id: string; name: string; provider: string }[]>([])
  const [draft, setDraft] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const load = async () => {
    setError(undefined)
    try {
      const [state, list] = await Promise.all([
        (ctx.client.rpc(ProvidersHubRpc) as any).visionGet({}) as Promise<{
          settings: { enabled: boolean; model: string }
          available: boolean
        }>,
        (ctx.client.rpc(ProvidersHubRpc) as any).visionModels({}) as Promise<{
          models: { id: string; name: string; provider: string }[]
        }>,
      ])
      setSettings(state.settings)
      setDraft(state.settings.model)
      setModels(list.models ?? [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(() => void load())

  const apply = async () => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = (await (ctx.client.rpc(ProvidersHubRpc) as any).visionSet({
        enabled: settings()?.enabled !== false,
        model: draft(),
      })) as { settings: { enabled: boolean; model: string } }
      setSettings(result.settings)
      setNotice("已应用，识图服务正在重启（几秒钟）。")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async () => {
    if (!settings()) return
    setSettings({ ...settings()!, enabled: !settings()!.enabled })
    await apply()
  }

  return (
    <div class="ph-section">
      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>
      <Show when={notice()}>
        <div class="ph-notice">{notice()}</div>
      </Show>

      <div class="ph-panel">
        <div class="ph-row">
          <span>当前识图模型</span>
          <strong>{settings()?.model ?? "—"}</strong>
          <span class="ph-muted" data-tone={settings()?.enabled ? "ok" : "warn"}>
            {settings()?.enabled ? "启用" : "停用"}
          </span>
        </div>
        <div class="ph-row">
          <span>识图服务</span>
          <button class="ph-btn ph-btn-sm" disabled={busy()} onClick={() => void toggle()}>
            {settings()?.enabled ? "停用" : "启用"}
          </button>
        </div>
        <div class="ph-row">
          <span>切换模型</span>
          <select class="ph-select" value={draft()} onChange={(event) => setDraft(event.currentTarget.value)}>
            <For each={models()}>
              {(model) => (
                <option value={model.id}>
                  {model.provider ? `${providerName(model.provider)} · ` : ""}
                  {model.name}
                </option>
              )}
            </For>
          </select>
          <button class="ph-btn ph-btn-sm" disabled={busy() || !draft()} onClick={() => void apply()}>
            应用
          </button>
        </div>
      </div>

      <p class="ph-muted">
        识图由 luma-mcp 调用本机网关完成，这里列出的是网关里声明支持 image 输入的模型。切换后 MCP
        服务器会重启，模型列表和工具会在几秒内刷新。
      </p>
    </div>
  )
}

function AggregateTab() {
  const ctx = usePlugin<typeof definition>()
  const [active, setActive] = createSignal<string>()
  const [mode, setMode] = createSignal<"expiry" | "manual">("expiry")
  const [order, setOrder] = createSignal<Record<string, number | null>>({})
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const load = async () => {
    setError(undefined)
    try {
      const [a, e] = await Promise.all([
        hub(ctx, "aggregate.activeProvider") as Promise<{ provider?: string }>,
        hub(ctx, "aggregate.expiryOrder") as Promise<{ order?: Record<string, number | null> }>,
      ])
      setActive(a.provider)
      setOrder(e.order ?? {})
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(() => void load())

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = (await fn()) as { orderMode?: string; cleared?: number }
      if (result?.orderMode) setMode(result.orderMode === "manual" ? "manual" : "expiry")
      if (typeof result?.cleared === "number") setNotice(`已恢复 ${result.cleared} 个候选为默认参与`)
      else setNotice(`${label}完成`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="ph-section">
      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>
      <Show when={notice()}>
        <div class="ph-notice">{notice()}</div>
      </Show>

      <div class="ph-panel">
        <div class="ph-row">
          <span>当前渠道</span>
          <strong>{active() ? providerName(active()!) : "—"}</strong>
        </div>
        <div class="ph-row">
          <span>轮换方式</span>
          <button
            class="ph-btn ph-btn-sm"
            disabled={busy()}
            onClick={() => void run("切换轮换方式", () => hub(ctx, "aggregate.setOrderMode", { mode: mode() === "manual" ? "expiry" : "manual" }))}
          >
            {mode() === "manual" ? "手动顺序" : "临期优先"}
          </button>
        </div>
        <div class="ph-row">
          <span>恢复默认参与</span>
          <button class="ph-btn ph-btn-sm" disabled={busy()} onClick={() => void run("恢复", () => hub(ctx, "aggregate.rejectNonExpiring"))}>
            让无临期积分的候选重新参与
          </button>
        </div>
      </div>

      <div class="ph-panel">
        <div class="ph-row">
          <span>候选到期时间</span>
        </div>
        <For each={Object.entries(order())}>
          {([provider, value]) => (
            <div class="ph-package">
              <span>{providerName(provider)}</span>
              <span class="ph-muted">{value === -1 ? "不参与" : value ? formatTime(value) : "无临期"}</span>
              <span />
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

function MoreTab() {
  const ctx = usePlugin<typeof definition>()
  const [nativeSearch, setNativeSearch] = createSignal<boolean>()
  const [sessionBalance, setSessionBalance] = createSignal<boolean>()
  const [checkin, setCheckin] = createSignal<{
    enabled?: boolean
    times?: string[]
    lastResult?: string
    lastAt?: number
    nextRunAt?: number
  }>()
  const [panelEntry, setPanelEntry] = createSignal<string>()
  const [ledger, setLedger] = createSignal<{ day: string; total: number }[]>([])
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const load = async () => {
    setError(undefined)
    try {
      const [ns, sb, ac, pe, th] = await Promise.all([
        hub(ctx, "nativeSearch.getEnabled") as Promise<{ enabled?: boolean }>,
        hub(ctx, "sessionBalance.getEnabled") as Promise<{ enabled?: boolean }>,
        hub(ctx, "usage.autoCheckin") as Promise<{
          autoCheckin?: { enabled?: boolean; times?: string[]; lastResult?: string; lastAt?: number; nextRunAt?: number }
        }>,
        hub(ctx, "panelEntry.get") as Promise<{ entry?: string }>,
        hub(ctx, "usage.tokenLedgerHistory") as Promise<{ history?: any[] }>,
      ])

      setNativeSearch(ns.enabled !== false)
      setSessionBalance(sb.enabled !== false)
      setCheckin(ac.autoCheckin ?? undefined)
      setPanelEntry(pe.entry)
      setLedger(
        (th.history ?? []).slice(0, 7).map((day: any) => {
          let total = 0
          for (const channel of day.channels ?? []) {
            for (const provider of channel.providers ?? []) {
              for (const account of provider.accounts ?? []) {
                for (const model of account.models ?? []) total += model.totalTokens ?? 0
              }
            }
          }
          return { day: day.day, total }
        }),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(() => void load())

  const toggle = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="ph-section">
      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>

      <div class="ph-panel">
        <div class="ph-row">
          <span>自动签到</span>
          <strong data-tone={checkin()?.enabled ? "ok" : "warn"}>{checkin()?.enabled ? "开启" : "关闭"}</strong>
          <button
            class="ph-btn ph-btn-sm"
            disabled={busy()}
            onClick={() => void toggle(() => hub(ctx, "usage.autoCheckin", { enabled: !checkin()?.enabled }))}
          >
            {checkin()?.enabled ? "关闭" : "开启"}
          </button>
        </div>
        <Show when={checkin()?.times?.length}>
          <div class="ph-row">
            <span>签到时间</span>
            <span class="ph-muted">{checkin()!.times!.join(" / ")}</span>
          </div>
        </Show>
        <Show when={checkin()?.nextRunAt}>
          <div class="ph-row">
            <span>下次运行</span>
            <span class="ph-muted">{formatTime(checkin()!.nextRunAt)}</span>
          </div>
        </Show>
        <Show when={checkin()?.lastResult}>
          <div class="ph-row">
            <span>上次结果</span>
            <span class="ph-muted">{checkin()!.lastResult}</span>
          </div>
        </Show>
      </div>

      <div class="ph-panel">
        <div class="ph-row">
          <span>原生搜索</span>
          <button
            class="ph-btn ph-btn-sm"
            disabled={busy()}
            onClick={() => void toggle(() => hub(ctx, "nativeSearch.setEnabled", { enabled: !nativeSearch() }))}
          >
            {nativeSearch() ? "关闭" : "开启"}
          </button>
        </div>
        <div class="ph-row">
          <span>会话余额</span>
          <button
            class="ph-btn ph-btn-sm"
            disabled={busy()}
            onClick={() => void toggle(() => hub(ctx, "sessionBalance.setEnabled", { enabled: !sessionBalance() }))}
          >
            {sessionBalance() ? "关闭" : "开启"}
          </button>
        </div>
        <div class="ph-row">
          <span>入口位置</span>
          <select
            class="ph-select"
            value={panelEntry()}
            onChange={(event) => void toggle(() => hub(ctx, "panelEntry.set", { entry: event.currentTarget.value }))}
          >
            <option value="sidebar">侧栏</option>
            <option value="titlebar">标题栏</option>
            <option value="hidden">隐藏</option>
          </select>
        </div>
      </div>

      <div class="ph-panel">
        <div class="ph-row">
          <span>Token 用量（近 7 天）</span>
        </div>
        <For each={ledger()}>
          {(day) => (
            <div class="ph-package">
              <span>{day.day}</span>
              <span class="ph-muted">{day.total.toLocaleString()} tokens</span>
              <span />
            </div>
          )}
        </For>
        <Show when={ledger().length === 0}>
          <p class="ph-muted">还没有用量记录。</p>
        </Show>
      </div>
    </div>
  )
}

function GatewayTab() {
  const ctx = usePlugin<typeof definition>()
  const [gateway, setGateway] = createSignal<Gateway>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const load = async () => {
    try {
      setGateway((await hub(ctx, "gateway.getEnabled")) as Gateway)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(() => void load())

  const toggle = async (enabled: boolean) => {
    setBusy(true)
    setError(undefined)
    try {
      await hub(ctx, "gateway.setEnabled", { enabled })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const toggleLan = async (allowLan: boolean) => {
    setBusy(true)
    setError(undefined)
    try {
      await hub(ctx, "gateway.setAllowLan", { allowLan })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="ph-section">
      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>

      <Show when={gateway()} fallback={<p class="ph-muted">读取网关状态…</p>}>
        {(state) => (
          <div class="ph-panel">
            <div class="ph-row">
              <span>状态</span>
              <strong data-tone={state().running ? "ok" : "warn"}>
                {state().running ? "运行中" : "未运行"}
                {state().blockedByEnv ? "（被环境变量阻止）" : ""}
              </strong>
            </div>
            <div class="ph-row">
              <span>地址</span>
              <code>{state().address ? `http://${state().address!.host}:${state().address!.port}/v1` : "—"}</code>
            </div>
            <div class="ph-row">
              <span>模型</span>
              <strong>{state().models?.length ?? 0} 个</strong>
            </div>
            <div class="ph-row">
              <span>访问密钥</span>
              <code class="ph-key">{state().apiKey?.value ?? "—"}</code>
              <button
                class="ph-btn ph-btn-sm"
                onClick={() => state().apiKey?.value && void ctx.system.copy(state().apiKey!.value)}
              >
                复制
              </button>
            </div>
            <div class="ph-row">
              <span>启用网关</span>
              <button class="ph-btn ph-btn-sm" disabled={busy()} onClick={() => void toggle(!state().enabled)}>
                {state().enabled ? "停用" : "启用"}
              </button>
            </div>
            <div class="ph-row">
              <span>允许局域网访问</span>
              <button class="ph-btn ph-btn-sm" disabled={busy()} onClick={() => void toggleLan(!state().allowLan)}>
                {state().allowLan ? "关闭" : "开启"}
              </button>
            </div>
            <Show when={state().lastError}>
              <div class="ph-error">{state().lastError}</div>
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

function ModelsTab() {
  const ctx = usePlugin<typeof definition>()
  const [order, setOrder] = createSignal<string[]>([])
  const [provider, setProvider] = createSignal<string>()
  const [models, setModels] = createSignal<ModelInfo[]>([])
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const load = async (id: string) => {
    setError(undefined)
    try {
      const result = (await hub(ctx, "model.list", { provider: id })) as { models: ModelInfo[] }
      setModels(result.models ?? [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMount(async () => {
    try {
      const next = (await hub(ctx, "provider.getOrder")) as { order: string[] }
      setOrder(next.order)
      setProvider(next.order[0])
      if (next.order[0]) await load(next.order[0])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  })

  const toggleModel = async (model: ModelInfo) => {
    setBusy(model.id)
    setError(undefined)
    try {
      await hub(ctx, "model.setDisabled", { provider: provider(), modelId: model.id, disabled: !model.disabled })
      setModels(models().map((item) => (item.id === model.id ? { ...item, disabled: !item.disabled } : item)))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <div class="ph-section">
      <div class="ph-toolbar">
        <select
          class="ph-select"
          value={provider()}
          onChange={(event) => {
            setProvider(event.currentTarget.value)
            void load(event.currentTarget.value)
          }}
        >
          <For each={order()}>{(id) => <option value={id}>{providerName(id)}</option>}</For>
        </select>
        <button
          class="ph-btn ph-btn-sm"
          disabled={!!busy() || !provider()}
          onClick={async () => {
            if (!provider()) return
            setBusy("bulk")
            try {
              await hub(ctx, "model.setAllDisabled", { provider: provider(), disabled: false })
              await load(provider()!)
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause))
            } finally {
              setBusy(undefined)
            }
          }}
        >
          全部启用
        </button>
        <button
          class="ph-btn ph-btn-sm"
          disabled={!!busy() || !provider()}
          onClick={async () => {
            if (!provider()) return
            setBusy("bulk")
            try {
              await hub(ctx, "model.setAllDisabled", { provider: provider(), disabled: true })
              await load(provider()!)
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause))
            } finally {
              setBusy(undefined)
            }
          }}
        >
          全部停用
        </button>
        <button
          class="ph-btn ph-btn-sm"
          disabled={!!busy() || !provider()}
          onClick={async () => {
            if (!provider()) return
            setBusy("bulk")
            try {
              await hub(ctx, "model.clearDead", { provider: provider() })
              await load(provider()!)
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause))
            } finally {
              setBusy(undefined)
            }
          }}
        >
          清除失效
        </button>
      </div>

      <Show when={error()}>
        <div class="ph-error">{error()}</div>
      </Show>

      <div class="ph-models">
        <For each={models()}>
          {(model) => (
            <label class="ph-model" data-disabled={model.disabled}>
              <input
                type="checkbox"
                checked={!model.disabled}
                disabled={busy() === model.id}
                onChange={() => void toggleModel(model)}
              />
              <span>{model.name || model.id}</span>
              <Show when={model.dead}>
                <span class="ph-badge" data-tone="warn">
                  失效
                </span>
              </Show>
            </label>
          )}
        </For>
      </div>
    </div>
  )
}
