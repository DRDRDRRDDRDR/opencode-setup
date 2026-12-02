import { createMemo, createSignal, For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { fieldsFor, missingFields } from "../catalog/normalize.ts"
import type { CatalogConnector, InstalledServer } from "../types.ts"
import { AuthBadge, categoryLabel, ConnectorIcon, StatusBadge } from "./bits.tsx"
import { connectServer, install } from "./client.ts"
import type { definition } from "./definition"

export interface ConnectorDialogProps {
  readonly connector: CatalogConnector
  readonly installed: readonly InstalledServer[]
  readonly onChanged: () => void
  readonly close: () => void
}

export function ConnectorDialog(props: ConnectorDialogProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const connector = props.connector
  const mode = connector.auth?.mode ?? "none"
  const fields = fieldsFor(connector)

  const existing = createMemo(() => props.installed.filter((server) => server.connectorId === connector.id))
  const [selected, setSelected] = createSignal<string[]>(connector.servers.map((server) => server.serverKey))
  const [credentials, setCredentials] = createSignal<Record<string, string>>({})
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [installedNow, setInstalledNow] = createSignal(false)

  const toggle = (key: string) => {
    setSelected((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    )
  }

  const setField = (key: string, value: string) => {
    setCredentials((current) => ({ ...current, [key]: value }))
  }

  const installNow = async () => {
    if (selected().length === 0) {
      setError(ctx.t("connector.noServers"))
      return
    }

    const missing = missingFields(connector, credentials())
    if (missing.length > 0) {
      setError(ctx.t("connector.missing", { fields: missing.map((field) => field.label).join(", ") }))
      return
    }

    setBusy(true)
    setError(undefined)
    try {
      const result = await install(ctx, {
        connectorId: connector.id,
        serverKeys: selected(),
        credentials: credentials(),
        registryUrl: ctx.stores.prefs.value.registryUrl,
      })
      setInstalledNow(true)
      props.onChanged()

      if (result.needsAuth.length === 0) {
        ctx.toast.show({ variant: "success", title: ctx.t("toast.installed", { name: connector.name }) })
        props.close()
        return
      }

      let failed: string | undefined
      for (const server of result.needsAuth) {
        try {
          await connectServer(ctx, server)
        } catch (cause) {
          failed = cause instanceof Error ? cause.message : String(cause)
        }
      }

      if (failed) {
        setError(ctx.t("connector.login.failed", { error: failed }))
        return
      }

      ctx.toast.show({
        variant: "success",
        title: ctx.t("toast.installed", { name: connector.name }),
        description: ctx.t("toast.login"),
      })
      props.close()
    } catch (cause) {
      setError(ctx.t("connector.install.failed", { error: cause instanceof Error ? cause.message : String(cause) }))
    } finally {
      setBusy(false)
    }
  }

  const login = async () => {
    const servers = existing().map((server) => server.serverName)
    if (servers.length === 0) return
    setBusy(true)
    setError(undefined)
    try {
      for (const server of servers) await connectServer(ctx, server)
      ctx.toast.show({ variant: "success", title: ctx.t("toast.login") })
      props.onChanged()
      props.close()
    } catch (cause) {
      setError(ctx.t("connector.login.failed", { error: cause instanceof Error ? cause.message : String(cause) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ui.Dialog
      title={connector.name}
      size="large"
      footer={
        <div class="mcp-connector-dialog-footer">
          <Show when={installedNow() || existing().length > 0}>
            <ui.Button icon="keyboard" busy={busy()} onClick={() => void login()}>
              {ctx.t("installed.login")}
            </ui.Button>
          </Show>
          <ui.Button variant="ghost" onClick={props.close}>
            {ctx.t("common.cancel")}
          </ui.Button>
          <ui.Button variant="contrast" icon="download" busy={busy()} onClick={() => void installNow()}>
            {existing().length > 0 || installedNow() ? ctx.t("connector.reinstall") : ctx.t("connector.install")}
          </ui.Button>
        </div>
      }
    >
      <div class="mcp-connector-dialog">
        <div class="mcp-connector-dialog-head">
          <ConnectorIcon icon={connector.icon} name={connector.name} size="large" />
          <div class="mcp-connector-dialog-title">
            <div class="mcp-connector-dialog-name">{connector.name}</div>
            <div class="mcp-connector-dialog-sub">
              <Show when={connector.vendor}>{connector.vendor}</Show>
              <Show when={connector.category}>
                <span> · {categoryLabel(connector.category, ctx.locale.locale())}</span>
              </Show>
            </div>
          </div>
          <div class="mcp-connector-dialog-badges">
            <AuthBadge mode={mode} />
            <Show when={existing().length > 0}>
              <span class="mcp-connector-badge" data-installed="true">
                {ctx.t("connector.installed")}
              </span>
            </Show>
          </div>
        </div>

        <Show when={connector.description || connector.summary}>
          <p class="mcp-connector-dialog-description">{connector.description || connector.summary}</p>
        </Show>

        <Show when={existing().length > 0}>
          <div class="mcp-connector-dialog-installed">
            <For each={existing()}>
              {(server) => (
                <div class="mcp-connector-dialog-installed-row">
                  <StatusBadge status={server.status} />
                  <code>{server.serverName}</code>
                </div>
              )}
            </For>
          </div>
        </Show>

        <section class="mcp-connector-dialog-section">
          <h3>{ctx.t("connector.servers")}</h3>
          <div class="mcp-connector-server-options">
            <For each={connector.servers}>
              {(server) => (
                <label class="mcp-connector-server-option">
                  <input
                    type="checkbox"
                    checked={selected().includes(server.serverKey)}
                    onChange={() => toggle(server.serverKey)}
                  />
                  <span class="mcp-connector-server-option-text">
                    <span class="mcp-connector-server-option-name">{server.serverName}</span>
                    <span class="mcp-connector-server-option-meta">
                      {server.transport}
                      <Show when={server.url}> · {server.url}</Show>
                      <Show when={server.command}>
                        {" · "}
                        {[server.command, ...(server.args ?? [])].join(" ")}
                      </Show>
                    </span>
                  </span>
                </label>
              )}
            </For>
          </div>
        </section>

        <Show when={fields.length > 0}>
          <section class="mcp-connector-dialog-section">
            <h3>{ctx.t("connector.credentials")}</h3>
            <Show when={connector.auth?.credentialDescription}>
              <p class="mcp-connector-dialog-hint">{connector.auth?.credentialDescription}</p>
            </Show>
            <For each={fields}>
              {(field) => (
                <div class="mcp-connector-field">
                  <label class="mcp-connector-field-label" for={`mcp-field-${connector.id}-${field.key}`}>
                    {field.label}
                    <Show when={field.required}>
                      <span class="mcp-connector-required"> *</span>
                    </Show>
                  </label>
                  <ui.TextInput
                    label={field.label}
                    type={field.secret ? "password" : "text"}
                    value={credentials()[field.key] ?? ""}
                    placeholder={field.placeholder}
                    onInput={(value) => setField(field.key, value)}
                  />
                  <Show when={field.description}>
                    <p class="mcp-connector-dialog-hint">{field.description}</p>
                  </Show>
                </div>
              )}
            </For>
            <p class="mcp-connector-dialog-hint">{ctx.t("connector.token.note")}</p>
          </section>
        </Show>

        <Show when={mode === "oauth2-pkce"}>
          <p class="mcp-connector-dialog-oauth">
            {existing().length > 0 || installedNow() ? ctx.t("connector.oauth.installed") : ctx.t("connector.oauth")}
          </p>
        </Show>

        <Show when={connector.auth?.credentialHelpUrl}>
          <button
            type="button"
            class="mcp-connector-link"
            onClick={() => {
              const url = connector.auth?.credentialHelpUrl
              if (url) ctx.system.openExternal(url)
            }}
          >
            {ctx.t("connector.help")}
          </button>
        </Show>

        <Show when={connector.homepage}>
          <button
            type="button"
            class="mcp-connector-link"
            onClick={() => {
              const url = connector.homepage
              if (url) ctx.system.openExternal(url)
            }}
          >
            {ctx.t("connector.homepage")}
          </button>
        </Show>

        <Show when={error()}>
          <div class="mcp-connector-error">{error()}</div>
        </Show>
      </div>
    </ui.Dialog>
  )
}
