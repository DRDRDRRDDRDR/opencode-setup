import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { DEFAULT_REGISTRY_URL } from "../constants.ts"
import type { CatalogPayload, CatalogSummary, InstalledPayload, InstalledServer } from "../types.ts"
import { AuthBadge, categoryLabel, ConnectorIcon, StatusBadge } from "./bits.tsx"
import { catalogGet, catalogList, connectServer, formatTime, installedList, remove, setEnabled } from "./client.ts"
import { ConnectorDialog } from "./connector-dialog.tsx"
import type { definition } from "./definition"

/**
 * The plugin's page under Settings: installed servers first, then the catalog.
 *
 * The page never writes MCP configuration itself. Every action goes through the
 * server part, which owns the records and applies them through OpenCode's MCP
 * transform, so the native Extensions → MCP page stays the source of truth for
 * what is running.
 */
export function SettingsView(_props: { readonly highlight?: string }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const prefs = ctx.stores.prefs

  const [catalog, setCatalog] = createSignal<CatalogPayload>()
  const [installed, setInstalled] = createSignal<InstalledPayload>()
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [query, setQuery] = createSignal("")
  const [category, setCategory] = createSignal<string>()
  const [opening, setOpening] = createSignal<string>()
  const [busyServer, setBusyServer] = createSignal<string>()

  const installedIds = createMemo(
    () =>
      new Set(
        (installed()?.servers ?? [])
          .map((server) => server.connectorId)
          .filter((id): id is string => Boolean(id)),
      ),
  )

  const refreshInstalled = async () => {
    setInstalled(await installedList(ctx))
  }

  const refreshCatalog = async (force: boolean) => {
    setCatalog(await catalogList(ctx, { registryUrl: prefs.value.registryUrl, refresh: force }))
  }

  const refresh = async (force = false) => {
    setLoading(true)
    setError(undefined)
    try {
      await Promise.all([refreshCatalog(force), refreshInstalled()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void refresh()
  })

  const filtered = createMemo(() => {
    const needle = query().trim().toLowerCase()
    return (catalog()?.connectors ?? []).filter((connector) => {
      if (category() && connector.category !== category()) return false
      if (!needle) return true
      return [connector.name, connector.vendor, connector.summary, connector.category, ...connector.tags]
        .filter((part): part is string => Boolean(part))
        .join(" ")
        .toLowerCase()
        .includes(needle)
    })
  })

  const openConnector = async (summary: CatalogSummary) => {
    setOpening(summary.id)
    setError(undefined)
    try {
      const detail = await catalogGet(ctx, { id: summary.id, registryUrl: prefs.value.registryUrl })
      ctx.dialogs.open((dialog) => (
        <ConnectorDialog
          connector={detail.connector}
          installed={installed()?.servers ?? []}
          onChanged={() => void refreshInstalled()}
          close={dialog.close}
        />
      ))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setOpening()
    }
  }

  const toggle = async (server: InstalledServer, enabled: boolean) => {
    setBusyServer(server.serverName)
    try {
      await setEnabled(ctx, { serverName: server.serverName, enabled })
      await refreshInstalled()
      ctx.toast.show({
        variant: "success",
        title: ctx.t(enabled ? "toast.enabled" : "toast.disabled", { name: server.connectorName ?? server.serverName }),
      })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: ctx.t("common.error"), description: message(cause) })
    } finally {
      setBusyServer()
    }
  }

  const signIn = async (server: InstalledServer) => {
    setBusyServer(server.serverName)
    try {
      await connectServer(ctx, server.serverName)
      await refreshInstalled()
      ctx.toast.show({ variant: "success", title: ctx.t("toast.login") })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: ctx.t("connector.login.failed", { error: message(cause) }) })
    } finally {
      setBusyServer()
    }
  }

  const uninstall = async (server: InstalledServer) => {
    const name = server.connectorName ?? server.serverName
    const ok = await ctx.dialogs.confirm({
      title: ctx.t("installed.remove.title", { name }),
      description: ctx.t("installed.remove.description"),
      confirm: ctx.t("installed.remove"),
      danger: true,
    })
    if (!ok) return

    setBusyServer(server.serverName)
    try {
      await remove(ctx, { serverNames: [server.serverName] })
      await refreshInstalled()
      ctx.toast.show({ variant: "success", title: ctx.t("toast.removed", { name }) })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: ctx.t("common.error"), description: message(cause) })
    } finally {
      setBusyServer()
    }
  }

  return (
    <ui.SettingsLayout
      title={ctx.t("settings.title")}
      description={ctx.t("settings.description")}
      actions={
        <ui.Button icon="refresh" busy={loading()} onClick={() => void refresh(true)}>
          {loading() ? ctx.t("settings.refreshing") : ctx.t("settings.refresh")}
        </ui.Button>
      }
    >
      <ui.SettingsSection title={ctx.t("installed.title")}>
        <Show
          when={(installed()?.servers.length ?? 0) > 0}
          fallback={
            <ui.SettingsRow title={ctx.t("installed.empty")}>
              <ui.Button icon="plus" onClick={() => void refresh(true)}>
                {ctx.t("catalog.title")}
              </ui.Button>
            </ui.SettingsRow>
          }
        >
          <For each={installed()?.servers ?? []}>
            {(server) => (
              <ui.SettingsRow
                title={
                  <span class="mcp-connector-row-title">
                    <ConnectorIcon icon={server.icon} name={server.connectorName ?? server.serverName} size="small" />
                    <span>{server.connectorName ?? server.serverName}</span>
                    <Show when={!server.managed}>
                      <span class="mcp-connector-badge" data-external="true">
                        {ctx.t("installed.external")}
                      </span>
                    </Show>
                  </span>
                }
                description={
                  <span class="mcp-connector-row-description">
                    <StatusBadge status={server.status} />
                    <code>{server.serverName}</code>
                    <Show when={server.url}>
                      <span class="mcp-connector-row-meta">{server.url}</span>
                    </Show>
                    <Show when={!server.managed}>
                      <span class="mcp-connector-row-meta">{ctx.t("installed.external.note")}</span>
                    </Show>
                    <Show when={server.status.status === "failed" && server.status.error}>
                      <span class="mcp-connector-row-error">{server.status.error}</span>
                    </Show>
                  </span>
                }
              >
                <Show when={server.managed}>
                  <div class="mcp-connector-row-actions">
                    <Show when={server.authMode === "oauth2-pkce" || server.status.status === "needs_auth"}>
                      <ui.Button
                        icon="lock"
                        busy={busyServer() === server.serverName}
                        onClick={() => void signIn(server)}
                      >
                        {ctx.t("installed.login")}
                      </ui.Button>
                    </Show>
                    <ui.Switch
                      label={ctx.t("installed.enable")}
                      hideLabel
                      checked={!server.disabled}
                      disabled={busyServer() === server.serverName}
                      onChange={(enabled) => void toggle(server, enabled)}
                    />
                    <ui.IconButton
                      icon="trash"
                      label={ctx.t("installed.remove")}
                      disabled={busyServer() === server.serverName}
                      onClick={() => void uninstall(server)}
                    />
                  </div>
                </Show>
              </ui.SettingsRow>
            )}
          </For>
        </Show>
      </ui.SettingsSection>

      <section class="mcp-connector-market">
        <header class="mcp-connector-market-head">
          <div class="mcp-connector-market-title">
            <h2>{ctx.t("catalog.title")}</h2>
            <p>{ctx.t("catalog.description")}</p>
          </div>
          <div class="mcp-connector-market-meta">
            <Show when={catalog()}>
              {(payload) => (
                <>
                  <span>{ctx.t("catalog.count", { count: filtered().length })}</span>
                  <span>·</span>
                  <span>{ctx.t("catalog.fetched", { time: formatTime(payload().fetchedAt) })}</span>
                </>
              )}
            </Show>
          </div>
        </header>

        <div class="mcp-connector-toolbar">
          <ui.TextInput
            class="mcp-connector-search"
            type="search"
            label={ctx.t("catalog.search")}
            placeholder={ctx.t("catalog.search")}
            value={query()}
            onInput={setQuery}
          />
          <div class="mcp-connector-chips" role="tablist" aria-label={ctx.t("catalog.title")}>
            <button
              type="button"
              class="mcp-connector-chip"
              data-active={category() === undefined}
              onClick={() => setCategory(undefined)}
            >
              {ctx.t("catalog.all")}
            </button>
            <For each={catalog()?.categories ?? []}>
              {(item) => (
                <button
                  type="button"
                  class="mcp-connector-chip"
                  data-active={category() === item}
                  onClick={() => setCategory(category() === item ? undefined : item)}
                >
                  {categoryLabel(item, ctx.locale.locale())}
                </button>
              )}
            </For>
          </div>
        </div>

        <Show when={catalog()?.stale}>
          <div class="mcp-connector-warning">
            {ctx.t("catalog.stale", { warning: catalog()?.warning ?? "" })}
          </div>
        </Show>

        <Show when={error()}>
          <div class="mcp-connector-error">
            <span>{error()}</span>
            <ui.Button icon="refresh" onClick={() => void refresh(true)}>
              {ctx.t("common.retry")}
            </ui.Button>
          </div>
        </Show>

        <Show
          when={filtered().length > 0}
          fallback={
            <div class="mcp-connector-empty">
              <Show when={loading()} fallback={<span>{ctx.t("catalog.empty")}</span>}>
                <ui.Loader size="large" />
                <span>{ctx.t("common.loading")}</span>
              </Show>
            </div>
          }
        >
          <div class="mcp-connector-grid">
            <For each={filtered()}>
              {(connector) => (
                <button
                  type="button"
                  class="mcp-connector-card"
                  disabled={opening() === connector.id}
                  onClick={() => void openConnector(connector)}
                >
                  <div class="mcp-connector-card-head">
                    <ConnectorIcon icon={connector.icon} name={connector.name} />
                    <div class="mcp-connector-card-title">
                      <span class="mcp-connector-card-name">{connector.name}</span>
                      <span class="mcp-connector-card-vendor">
                        {[connector.vendor, categoryLabel(connector.category, ctx.locale.locale())]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    <Show when={connector.featured}>
                      <span class="mcp-connector-badge" data-featured="true">
                        {ctx.t("catalog.featured")}
                      </span>
                    </Show>
                  </div>

                  <p class="mcp-connector-card-summary">{connector.summary}</p>

                  <div class="mcp-connector-card-foot">
                    <AuthBadge mode={connector.authMode} />
                    <span>{ctx.plural("catalog.servers", connector.serverCount)}</span>
                    <Show when={installedIds().has(connector.id)}>
                      <span class="mcp-connector-badge" data-installed="true">
                        {ctx.t("connector.installed")}
                      </span>
                    </Show>
                  </div>
                </button>
              )}
            </For>
          </div>
        </Show>
      </section>

      <ui.SettingsSection title={ctx.t("settings.general")}>
        <ui.SettingsRow
          id="registry"
          title={ctx.t("settings.registry")}
          description={ctx.t("settings.registry.description")}
        >
          <div class="mcp-connector-registry">
            <ui.TextInput
              class="mcp-connector-registry-input"
              label={ctx.t("settings.registry")}
              value={prefs.value.registryUrl}
              onInput={(registryUrl) =>
                prefs.update((draft) => {
                  draft.registryUrl = registryUrl
                })
              }
            />
            <ui.Button
              variant="ghost"
              disabled={prefs.value.registryUrl === DEFAULT_REGISTRY_URL}
              onClick={() =>
                prefs.update((draft) => {
                  draft.registryUrl = DEFAULT_REGISTRY_URL
                })
              }
            >
              {ctx.t("settings.registry.reset")}
            </ui.Button>
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow
          id="titlebar"
          title={ctx.t("settings.titlebar")}
          description={ctx.t("settings.titlebar.description")}
        >
          <ui.Switch
            label={ctx.t("settings.titlebar")}
            hideLabel
            checked={prefs.value.showTitlebar}
            onChange={(showTitlebar) =>
              prefs.update((draft) => {
                draft.showTitlebar = showTitlebar
              })
            }
          />
        </ui.SettingsRow>
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
