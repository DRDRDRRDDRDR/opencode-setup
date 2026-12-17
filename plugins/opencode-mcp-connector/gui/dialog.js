const ui = require("@opencode/ui")

/** @param {WindowContext} ctx */
function connectorDialog(ctx, { installed, redraw, changed, servers }) {
  const { I18n, Dialog, Toast, System } = ctx.services
  const t = (key, args = {}) => I18n.T(key, args)
  let active

  function clear() {
    if (!active) return
    for (const { editor } of active.fields) editor.SetText("")
    active = undefined
    redraw()
  }
  function close() {
    if (active && Dialog.IsOpen("connector")) Dialog.Close()
    clear()
  }
  ctx.Disposing.Connect(clear)

  /** @param {import('../src/types').ConnectorPayload} payload */
  function open(payload, registryUrl, api) {
    close()
    const { connector, fields } = payload
    active = {
      connector, registryUrl, api,
      selected: new Set(connector.servers.map((s) => s.serverKey)),
      fields: fields.map((field) => ({ field, editor: ctx.CreateEditor("") })),
      busy: false, error: "",
    }
    redraw()
    Dialog.Open("connector")
  }

  async function submit(form, login) {
    if (form.busy || active !== form) return
    const { connector, registryUrl, fields, selected, api } = form
    if (!login) {
      const missing = fields.filter(({ field, editor }) => field.required && !editor.Text().trim())
      form.error = !selected.size ? t("connector.noServers") : missing.length
        ? t("connector.missing", { fields: missing.map(({ field }) => field.label).join(", ") }) : ""
      redraw()
      if (form.error) return
    }
    form.busy = true
    form.error = ""
    redraw()
    let signingIn = !!login
    try {
      let targets = login
      if (!login) {
        const result = await api.rpc("install", {
          connectorId: connector.id, registryUrl, serverKeys: [...selected],
          credentials: Object.fromEntries(fields.map(({ field, editor }) => [field.key, editor.Text()])),
        })
        for (const { editor } of fields) editor.SetText("")
        Toast.Success(t("toast.installed", { name: connector.name }))
        await installed()
        targets = result.needsAuth.map((serverName) => ({ serverName, authMode: "oauth2-pkce" }))
      }
      signingIn = true
      for (const item of targets) {
        if (form !== active) return
        await api.connect(item.serverName, item.authMode === "oauth2-pkce" || item.status?.status === "needs_auth")
      }
      if (targets.length) {
        await installed()
        Toast.Success(t("connector.oauth.success"))
      }
      if (form === active) close()
    } catch (cause) {
      form.error = t(signingIn ? "connector.login.failed" : "connector.install.failed", { error: cause.message || String(cause) })
    } finally {
      form.busy = false
      redraw()
    }
  }

  ctx.AddDialog({
    id: "connector", size: "large", onDismiss: clear,
    render: (view) => view.Memo("connector", changed.Version(), () => {
      if (!active) return null
      const form = active
      const { connector, fields, selected, busy, error } = form
      const existing = servers().filter((item) => item.managed && item.connectorId === connector.id)
      const mode = connector.auth?.mode || "none"
      const link = (key, href) => /^https?:\/\//i.test(href) && ui.button({
        text: t(key), variant: "ghost", onPress: view.Handler(() => System.OpenExternal(href)),
      })
      return ui.col({ w: "full", gap: 12, pad: 16 }, [
        ui.dialogHeader({ title: connector.name, description: connector.vendor, badge: t(`catalog.auth.${mode}`) }),
        ui.col({ w: "full", maxH: 420, scrollY: true, gap: 10 }, [
          ui.text(connector.description || connector.summary || "", { wrap: true }),
          ...existing.map((item) => ui.text(`${item.serverName} · ${t(`installed.status.${item.status.status}`)}`)),
          ui.text(t("connector.servers"), { weight: "semibold" }),
          ...connector.servers.map((item) => ui.checkbox({
            text: item.serverName, checked: selected.has(item.serverKey), disabled: busy,
            description: `${item.transport} · ${item.url || [item.command, ...(item.args || [])].join(" ")}`,
            onChange: view.Handler(() => {
              if (selected.has(item.serverKey)) selected.delete(item.serverKey)
              else selected.add(item.serverKey)
              redraw()
            }),
          })),
          !!fields.length && ui.text(t("connector.credentials"), { weight: "semibold" }),
          connector.auth?.credentialDescription && ui.text(connector.auth.credentialDescription, { wrap: true }),
          ...fields.map(({ field, editor }) => ui.col({ gap: 4 }, [
            ui.text(field.label + (field.required ? " *" : "")),
            ui.field({ editor, secure: !!field.secret, label: field.label, placeholder: field.placeholder, disabled: busy }),
            field.description && ui.text(field.description, { color: "text-weak", wrap: true }),
          ])),
          !!fields.length && ui.text(t("connector.token.note"), { wrap: true, color: "text-weak" }),
          mode === "oauth2-pkce" && ui.text(t(existing.length ? "connector.oauth.installed" : "connector.oauth"), { wrap: true }),
          ui.row({ wrap: true }, [link("connector.help", connector.auth?.credentialHelpUrl), link("connector.homepage", connector.homepage)]),
        ]),
        error && ui.text(error, { color: "status-danger", wrap: true }),
        ui.row({ gap: 8, justify: "end", wrap: true }, [
          existing.length > 0 && ui.button({ text: t("installed.login"), disabled: busy,
            onPress: view.Handler(() => submit(form, existing)) }),
          ui.button({ text: t("common.cancel"), onPress: view.Handler(close) }),
          ui.button({ text: t(existing.length ? "connector.reinstall" : "connector.install"), variant: "contrast",
            loading: busy, disabled: busy, onPress: view.Handler(() => submit(form, null)) }),
        ]),
      ])
    }),
  })
  return { open, close }
}

module.exports = { connectorDialog }
