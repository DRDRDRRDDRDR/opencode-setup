import {
  Command,
  MenuItem,
  Panel,
  SettingsPage,
  Style,
  TitlebarItem,
  type PanelTab,
  type Plugin,
} from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { PanelView } from "./panel"
import { SettingsView } from "./settings"
import css from "./style.css?inline"

// Runs in every desktop app window. Keep it synchronous and light: register
// contributions here, and do expensive work inside components or createKeyed.
export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  // Panel keys are "<plugin id>:<tab id>".
  const key = `${ctx.id}:main`

  const toggle = () => {
    const session = ctx.sessions.current()
    if (session) ctx.layout.toggle(key, session)
  }

  const openMarket = () => ctx.layout.settings(ctx.id)

  ctx.add(Style, css)

  // Return the same tab object while it is unchanged, and read its labels from getters.
  const tab: PanelTab = {
    id: "main",
    get title() {
      return ctx.t("panel.title")
    },
    closable: "compact",
    fallback: true,
  }

  ctx.add(Panel, {
    id: "main",
    region: "side",
    mobile: {
      get title() {
        return ctx.t("panel.title")
      },
      order: 50,
      kind: "menu",
      icon: "mcp",
    },
    list: (input) => (input.open.includes("main") ? [tab] : []),
    render: (props) => <PanelView session={props.session} />,
  })

  // Published as "<plugin id>.toggle" in the command palette and Settings > Shortcuts.
  ctx.add(
    Command,
    (): Command => ({
      id: "toggle",
      title: ctx.t("command.toggle"),
      group: ctx.t("title"),
      section: "session",
      enabled: !!ctx.sessions.current(),
      run: toggle,
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      title: ctx.t("command.open"),
      group: ctx.t("title"),
      run: openMarket,
    }),
  )

  // A launcher in the side panel's + menu and its New tab view.
  ctx.add(MenuItem, (): MenuItem => {
    const session = ctx.sessions.current()

    return {
      menu: "session.panel",
      id: "open",
      title: ctx.t("panel.title"),
      icon: "mcp",
      keybind: `${ctx.id}.toggle`,
      opened: !!session && ctx.layout.state(key, session) !== "closed",
      run: () => {
        if (session) ctx.layout.open(key, session)
      },
    }
  })

  // A titlebar pill that follows the stored preference; returning undefined withdraws it.
  ctx.add(TitlebarItem, (): TitlebarItem | undefined =>
    ctx.stores.prefs.value.showTitlebar
      ? { id: "status", label: ctx.t("titlebar.label"), icon: "mcp", run: openMarket }
      : undefined,
  )

  ctx.add(SettingsPage, {
    id: ctx.id,
    icon: "mcp",
    get title() {
      return ctx.t("settings.title")
    },
    get entries() {
      return [
        { id: "market", title: ctx.t("catalog.title"), keywords: "mcp connector marketplace catalog install" },
        { id: "registry", title: ctx.t("settings.registry"), keywords: "registry url catalog" },
        { id: "titlebar", title: ctx.t("settings.titlebar"), keywords: "titlebar pill" },
      ]
    },
    render: (input) => <SettingsView highlight={input.target} />,
  })
}
