import { Command, SettingsPage, Style, type Plugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { SettingsView } from "./settings"
import { registerStatusStrip } from "./pill.tsx"
import { hubTheme } from "./hub-theme.ts"
import css from "./style.css?inline"

// Runs in every desktop window. Register contributions only; data loads inside
// the view so window startup stays light.
export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  ctx.add(Style, css)
  ctx.add(Style, hubTheme)
  registerStatusStrip(ctx)

  const open = () => ctx.layout.settings(ctx.id)

  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      title: "Providers Hub",
      group: "Providers Hub",
      section: "general",
      run: open,
    }),
  )

  ctx.add(SettingsPage, {
    id: ctx.id,
    icon: "providers",
    title: "Providers Hub",
    get entries() {
      return [
        { id: "jethub", title: "Jet Hub", keywords: "accounts credits gateway models aggregate backup" },
        { id: "vision", title: "识图", keywords: "vision image model luma" },
      ]
    },
    render: (input: { target?: string }) => <SettingsView highlight={input.target} />,
  })
}
