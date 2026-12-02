import { createSignal, For, onMount, Show } from "solid-js"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import type { InstalledServer } from "../types.ts"
import { ConnectorIcon, StatusBadge } from "./bits.tsx"
import { connectServer, installedList, setEnabled } from "./client.ts"
import type { definition } from "./definition"

/**
 * The side panel: a compact view of every MCP server this plugin manages, with
 * the two actions people reach for most often, sign in and enable/disable.
 * The full catalog lives in Settings; the button at the bottom opens it.
 */
export function PanelView(_props: { readonly session: MountedSession }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const [servers, setServers] = createSignal<InstalledServer[]>()
  const [loading, setLoading] = createSignal(false)
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const refresh = async () => {
    setLoading(true)
    setError(undefined)
    try {
      const payload = await installedList(ctx)
      setServers([...payload.servers])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void refresh()
  })

  const signIn = async (server: InstalledServer) => {
    setBusy(server.serverName)
    try {
      await connectServer(ctx, server.serverName)
      await refresh()
      ctx.toast.show({ variant: "success", title: ctx.t("toast.login") })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: ctx.t("connector.login.failed", { error: message(cause) }) })
    } finally {
      setBusy()
    }
  }

  const toggle = async (server: InstalledServer, enabled: boolean) => {
    setBusy(server.serverName)
    try {
      await setEnabled(ctx, { serverName: server.serverName, enabled })
      await refresh()
      ctx.toast.show({
        variant: "success",
        title: ctx.t(enabled ? "toast.enabled" : "toast.disabled", { name: server.connectorName ?? server.serverName }),
      })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: ctx.t("common.error"), description: message(cause) })
    } finally {
      setBusy()
    }
  }

  return (
    <div class="mcp-connector-panel">
      <header class="mcp-connector-panel-head">
        <span class="mcp-connector-panel-title">{ctx.t("panel.heading")}</span>
        <ui.Tooltip value={ctx.t("panel.refresh")}>
          <ui.IconButton icon="refresh" label={ctx.t("panel.refresh")} busy={loading()} onClick={() => void refresh()} />
        </ui.Tooltip>
      </header>

      <Show when={error()}>
        <div class="mcp-connector-error">{error()}</div>
      </Show>

      <div class="mcp-connector-panel-body">
        <Show
          when={(servers()?.length ?? 0) > 0}
          fallback={
            <div class="mcp-connector-panel-empty">
              <ui.Icon name="mcp" size="large" />
              <p>{ctx.t("panel.empty")}</p>
            </div>
          }
        >
          <For each={servers()}>
            {(server) => (
              <div class="mcp-connector-panel-row" data-disabled={server.disabled}>
                <ConnectorIcon icon={server.icon} name={server.connectorName ?? server.serverName} size="small" />
                <div class="mcp-connector-panel-row-text">
                  <span class="mcp-connector-panel-row-name">{server.connectorName ?? server.serverName}</span>
                  <span class="mcp-connector-panel-row-meta">
                    <StatusBadge status={server.status} />
                    <Show when={!server.managed}>
                      <span>{ctx.t("installed.external")}</span>
                    </Show>
                  </span>
                </div>
                <Show when={server.managed}>
                  <Show when={server.authMode === "oauth2-pkce" || server.status.status === "needs_auth"}>
                    <ui.Tooltip value={ctx.t("installed.login")}>
                      <ui.IconButton
                        icon="lock"
                        label={ctx.t("installed.login")}
                        busy={busy() === server.serverName}
                        onClick={() => void signIn(server)}
                      />
                    </ui.Tooltip>
                  </Show>
                  <ui.Switch
                    label={ctx.t(server.disabled ? "installed.enable" : "installed.disable")}
                    hideLabel
                    checked={!server.disabled}
                    disabled={busy() === server.serverName}
                    onChange={(enabled) => void toggle(server, enabled)}
                  />
                </Show>
              </div>
            )}
          </For>
        </Show>
      </div>

      <footer class="mcp-connector-panel-foot">
        <ui.Button variant="contrast" icon="plus" onClick={() => ctx.layout.settings(ctx.id)}>
          {ctx.t("panel.open")}
        </ui.Button>
      </footer>
    </div>
  )
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
