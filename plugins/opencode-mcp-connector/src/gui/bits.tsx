import { Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { AuthMode, McpStatus } from "../types.ts"
import type { definition } from "./definition"

const CATEGORY_EN: Record<string, string> = {
  调研分析: "Research",
  金融投资: "Finance",
  效率工具: "Productivity",
  法律合规: "Legal",
  设计创意: "Design",
  开发工具: "Developer",
  办公协作: "Collaboration",
  其他: "Other",
}

export function categoryLabel(category: string | undefined, locale: string): string {
  if (!category) return ""
  if (locale.toLowerCase().startsWith("zh")) return category
  return CATEGORY_EN[category] ?? category
}

export function AuthBadge(props: { readonly mode: AuthMode }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <span class="mcp-connector-badge" data-auth={props.mode}>
      {ctx.t(`catalog.auth.${props.mode}`)}
    </span>
  )
}

export function StatusBadge(props: { readonly status: McpStatus }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <span class="mcp-connector-status" data-status={props.status.status}>
      <span class="mcp-connector-status-dot" />
      {ctx.t(`installed.status.${props.status.status}`)}
    </span>
  )
}

export function ConnectorIcon(props: { readonly icon?: string; readonly name: string; readonly size?: "small" | "large" }) {
  const size = () => (props.size === "large" ? "mcp-connector-icon-large" : "mcp-connector-icon-small")
  return (
    <Show
      when={props.icon?.startsWith("http")}
      fallback={
        <span class={`mcp-connector-icon ${size()}`} aria-hidden="true">
          {props.icon || props.name.slice(0, 1).toUpperCase()}
        </span>
      }
    >
      <img
        class={`mcp-connector-icon ${size()}`}
        src={props.icon}
        alt=""
        loading="lazy"
        referrerpolicy="no-referrer"
      />
    </Show>
  )
}
