const plugin = require("@opencode/plugin")

module.exports = plugin.defineApp((ctx) => {
  const { App, I18n, Toast } = ctx.services
  ctx.AddMenubarItem({
    id: "about", menu: "help", label: I18n.T("menu.about"),
    run: () => Toast.Info(I18n.T("title"), `OpenCode ${App.Version} · ${App.Platform} · ${App.HostWindowCount()} ×`),
  })
})
