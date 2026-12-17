const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { client } = require("./client")
const { connectorDialog } = require("./dialog")

const DEFAULT_URL = "https://cdn.jsdelivr.net/gh/duhu2000/dsh-mcp-connector-registry@main/catalog.json"
const labels = {
  调研分析: "Research", 金融投资: "Finance", 效率工具: "Productivity", 法律合规: "Legal",
  设计创意: "Design", 开发工具: "Developer", 办公协作: "Collaboration", 其他: "Other",
}

function icon(src, name) {
  const remote = /^https?:\/\//i.test(src)
  const fallback = ui.text(!remote && src || name.slice(0, 1), { weight: "bold", truncate: true, maxW: 32 })
  return remote ? ui.image({ src, w: 28, h: 28, radius: 6 }, fallback) : fallback
}

module.exports = plugin.defineWindow((ctx) => {
  const { Layout, Store, Toast, Dialog, I18n, App, Servers, Server } = ctx.services
  const t = (key, args = {}) => I18n.T(key, args)
  const categoryLabel = (name) => App.Locale().startsWith("zh") ? name : labels[name] || name
  const titlebar = Store.Value("show-titlebar", false)
  const registry = Store.Value("registry-url", DEFAULT_URL)
  const url = ctx.CreateEditor(registry.Get())
  const search = ctx.CreateEditor("")
  const changed = ctx.CreateSignal()
  const redraw = () => changed.Fire()
  const open = () => Layout.OpenSettings(ctx.id)
  let api = client(ctx)
  /** @type {import('../src/types').InstalledServer[]} */
  let servers = []
  /** @type {import('../src/types').CatalogPayload | undefined} */
  let catalog
  let category = ""
  let error = ""
  let busy = false
  let loaded = false
  let requested = false
  let revision = 0

  async function installed() {
    const current = api
    const id = ++revision
    const result = await current.rpc("installedList")
    if (id === revision && current === api) servers = result.servers
    redraw()
  }

  // Avoid loading the public registry until the user opens the marketplace.
  function refresh(market, force = false) {
    const current = api
    const registryUrl = registry.Get()
    const report = (cause) => {
      if (current === api) error = cause.message || String(cause)
      redraw()
    }
    error = ""
    loaded = true
    task.defer(() => installed().catch(report))
    if (!market) return
    requested = true
    task.defer(async () => {
      try {
        const result = await current.rpc("catalogList", { registryUrl, refresh: force })
        if (current === api && registry.Get() === registryUrl) catalog = result
      } catch (cause) {
        report(cause)
      }
      redraw()
    })
  }

  async function act(action) {
    if (busy) return
    busy = true
    redraw()
    try {
      await action(api)
    } catch (cause) {
      Toast.Error(t("common.error"), cause.message || String(cause))
    } finally {
      busy = false
      redraw()
    }
  }

  const details = connectorDialog(ctx, { installed, redraw, changed, servers: () => servers })
  function changeServer() {
    if (api.server === Servers.Current()) return
    api = client(ctx)
    details.close()
    loaded = requested = false
    servers = []
    catalog = undefined
    redraw()
  }
  Servers.Changed.Connect(changeServer)
  ctx.services.Sessions.RoutedChanged.Connect(changeServer)
  Server.Connected.Connect((online) => { if (online && loaded) refresh(requested && !catalog) })
  Server.OnEvent("mcp.").Connect(() => { if (loaded) refresh(false) })
  registry.Changed.Connect((value) => {
    url.SetText(value)
    category = ""
    catalog = undefined
    if (requested) refresh(true, true)
    redraw()
  })
  search.Changed.Connect(redraw)
  titlebar.Changed.Connect(redraw)
  I18n.Changed.Connect(redraw)

  function applyUrl() {
    const next = url.Text().trim() || DEFAULT_URL
    if (next !== registry.Get()) registry.Set(next)
    else refresh(true, true)
    redraw()
  }
  url.Submitted.Connect(applyUrl)

  /** @param {View} view @param {import('../src/types').InstalledServer} item */
  function serverRow(view, item, compact) {
    const { serverName, managed, disabled, status } = item
    const name = item.connectorName || serverName
    const oauth = item.authMode === "oauth2-pkce" || status.status === "needs_auth"
    return ui.row({ key: serverName, align: "center", gap: 8, py: 6, wrap: true }, [
      icon(item.icon, name),
      ui.col({ grow: 1, minW: 90, gap: 3 }, [
        ui.text(name, { weight: "medium", truncate: true }),
        ui.text([name !== serverName && serverName, t(`installed.status.${status.status}`),
          !managed && t("installed.external"), !compact && item.url].filter(Boolean).join(" · "),
          { size: 12, color: "text-weak", wrap: true }),
        !compact && !managed && ui.text(t("installed.external.note"), { size: 12, color: "text-weak" }),
        !compact && status.error && ui.text(status.error, { color: "status-danger", wrap: true }),
      ]),
      managed && oauth && ui.button({ text: t("installed.login"), disabled: busy || disabled,
        onPress: view.Handler(() => act(async (current) => {
          await current.connect(serverName, true)
          await installed()
          Toast.Success(t("connector.oauth.success"))
        })),
      }),
      managed && ui.switch({ label: t(disabled ? "installed.enable" : "installed.disable"),
        checked: !disabled, disabled: busy, onChange: view.Handler(() => act(async (current) => {
          await current.rpc("setEnabled", { serverName, enabled: disabled })
          await installed()
          Toast.Success(t(disabled ? "toast.enabled" : "toast.disabled", { name }))
        })),
      }),
      managed && !compact && ui.button({ text: t("installed.remove"), disabled: busy, variant: "ghost",
        onPress: view.Handler(() => act(async (current) => {
          if (!await Dialog.ConfirmAsync({ title: t("installed.remove.title", { name }),
            body: t("installed.remove.description"), confirmLabel: t("installed.remove"), destructive: true })) return
          if (current !== api) return
          await current.rpc("remove", { serverNames: [serverName] })
          await installed()
          Toast.Success(t("toast.removed", { name }))
        })),
      }),
    ])
  }

  /** @param {View} view */
  function list(view, compact) {
    if (!loaded || (!compact && !requested)) refresh(!compact)
    return ui.col({ gap: 6, w: "full" }, [
      ui.row({ align: "center", justify: "between", wrap: true }, [
        ui.text(t(compact ? "panel.heading" : "installed.title"), { weight: "semibold" }),
        ui.button({ text: t(compact ? "panel.refresh" : "settings.refresh"),
          onPress: view.Handler(() => compact ? refresh(false) : applyUrl()) }),
      ]),
      error && ui.text(error, { wrap: true, color: "status-danger" }),
      ...servers.map((item) => serverRow(view, item, compact)),
      !servers.length && ui.text(t(compact ? "panel.empty" : "installed.empty"), { color: "text-weak" }),
    ])
  }

  /** @param {View} view */
  function market(view) {
    const needle = search.Text().trim().toLowerCase()
    const filtered = (catalog?.connectors || []).filter((item) =>
      (!category || category === item.category) && [item.name, item.vendor, item.summary, item.category,
        categoryLabel(item.category), ...item.tags].join(" ").toLowerCase().includes(needle))
    const ids = new Set(servers.map((s) => s.connectorId))
    const registryUrl = catalog?.source
    return ui.col({ gap: 10, w: "full", key: "market" }, [
      ui.text(t("catalog.title"), { weight: "semibold" }),
      ui.row({ gap: 8, wrap: true }, [
        ui.field({ editor: search, placeholder: t("catalog.search"), clearable: true, grow: 1, minW: 150 }),
        ui.select({ value: category, options: ["", ...(catalog?.categories || [])].map((value) =>
          ({ value, label: categoryLabel(value) || t("catalog.all") })),
          onChange: view.Handler((event) => { category = event.value || ""; redraw() }),
        }),
      ]),
      catalog && ui.text(`${t("catalog.count", { count: filtered.length })} · ${t("catalog.fetched", {
        time: I18n.Date(catalog.fetchedAt, "dateTime"),
      })}`, { size: 12, color: "text-weak" }),
      catalog?.stale && ui.text(t("catalog.stale", { warning: catalog.warning || "" }), { color: "status-warning", wrap: true }),
      !filtered.length && !error && ui.text(t(catalog ? "catalog.empty" : "common.loading")),
      !!filtered.length && ui.virtualList({
        key: "connectors", h: 410, w: "full", count: filtered.length, estimatedRowHeight: 98,
        version: changed.Version(), gap: 8, rowKey: (i) => filtered[i].id,
        renderRow: (i) => {
          const item = filtered[i]
          return ui.row({ gap: 12, pad: 12, radius: 8, fill: "surface-1", hover: "surface-hover", role: "button",
            label: item.name, cursor: "pointer", disabled: busy,
            onPress: view.Handler(() => act(async (current) => {
              const result = await current.rpc("catalogGet", { id: item.id, registryUrl })
              if (current === api && registryUrl === catalog?.source) details.open(result, registryUrl, current)
            })),
          }, [
            icon(item.icon, item.name),
            ui.col({ grow: 1, shrink: true, gap: 4 }, [
              ui.text([item.name, item.vendor, categoryLabel(item.category)].filter(Boolean).join(" · "), { weight: "medium" }),
              item.summary && ui.text(item.summary, { color: "text-weak", wrap: true, maxLines: 2 }),
              ui.text([t(`catalog.auth.${item.authMode}`), t("catalog.servers", { count: item.serverCount }),
                item.featured && t("catalog.featured"), ids.has(item.id) && t("connector.installed")]
                .filter(Boolean).join(" · "), { size: 12, color: "text-interactive" }),
            ]),
          ])
        },
      }),
    ])
  }

  ctx.AddCommand({ id: "toggle", title: t("command.toggle"), group: t("title"), section: "session",
    requiresSession: true, run: () => Layout.TogglePanel("main") })
  ctx.AddCommand({ id: "open", title: t("command.open"), group: t("title"), run: open })
  ctx.AddPanel({
    id: "main", title: t("panel.title"), icon: "mcp", pane: "side", fallback: true, launcher: true,
    mobile: { title: t("panel.title"), order: 50, kind: "menu", icon: "mcp" },
    render: (view) => view.Memo("panel", changed.Version(), () =>
      ui.col({ pad: 12, gap: 12, h: "full", scrollY: true }, [list(view, true),
        ui.button({ variant: "contrast", text: t("panel.open"), onPress: view.Handler(open) }),
      ])),
  })
  ctx.AddTitlebarItem({ id: "status", run: open,
    show: () => titlebar.Get() ? { label: t("titlebar.label"), icon: "mcp", title: t("title") } : null })
  ctx.AddSettingsPage({
    id: ctx.id, title: t("settings.title"), description: t("settings.description"), icon: "mcp",
    entries: [{ id: "market", title: t("catalog.title"), keywords: "marketplace mcp install" },
      { id: "registry", title: t("settings.registry") }, { id: "titlebar", title: t("settings.titlebar") }],
    render: (view) => view.Memo("settings", changed.Version(), () => ui.col({ gap: 16, w: "full" }, [
      list(view, false), market(view), ui.divider(),
      ui.text(t("settings.general"), { weight: "semibold" }),
      ui.text(t("settings.registry"), { key: "registry" }),
      ui.text(t("settings.registry.description"), { color: "text-weak", wrap: true }),
      ui.field({ editor: url, w: "full", label: t("settings.registry") }),
      ui.row({ gap: 6, wrap: true }, [
        ui.button({ text: t("common.confirm"), onPress: view.Handler(applyUrl) }),
        ui.button({ text: t("settings.registry.reset"), onPress: view.Handler(() => {
          url.SetText(DEFAULT_URL)
          applyUrl()
        }) }),
      ]),
      ui.row({ key: "titlebar", gap: 10, align: "center" }, [
        ui.text(t("settings.titlebar"), { grow: 1 }),
        ui.switch({ checked: titlebar.Get(), label: t("settings.titlebar"),
          onChange: view.Handler(() => titlebar.Set(!titlebar.Get())) }),
      ]),
    ])),
  })
})
