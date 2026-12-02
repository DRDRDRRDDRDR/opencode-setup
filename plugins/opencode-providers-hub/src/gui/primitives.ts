import { createElement } from "react"

export interface MenuItemShape {
  id: string
  label: string
}

export interface MenuProps {
  open: boolean
  onClose?: () => void
  items: readonly MenuItemShape[]
  selectedId?: string
  onSelect?: (id: string) => void
  align?: "start" | "end"
  portal?: boolean
  anchor?: unknown
}

/**
 * Stand-in for the one component the vendored Jet Hub client imports from
 * `@deepseek-ai/dsh-client-ui-primitives`.
 *
 * Upstream uses `Menu` for one dropdown (the panel-entry card) with
 * `portal: true`; nothing else from that package is referenced. Rendering the
 * list inline next to its anchor keeps the original component tree working
 * without pulling in the DSH design system.
 */
export function Menu(props: MenuProps) {
  if (!props.open) return (props.anchor ?? null) as never

  const list = createElement(
    "div",
    { className: "dim-jh-menuList", role: "menu" },
    props.items.map((item) =>
      createElement(
        "button",
        {
          key: item.id,
          type: "button",
          role: "menuitem",
          className: "dim-jh-menuItem",
          "data-selected": item.id === props.selectedId,
          onClick: () => {
            props.onClose?.()
            props.onSelect?.(item.id)
          },
        },
        item.label,
      ),
    ),
  )

  if (props.anchor && typeof props.anchor === "object") {
    return createElement("div", { className: "dim-jh-menuAnchor" }, props.anchor as never, list)
  }
  return list as never
}

export function IconChevronDownOutlineRegular(props: { className?: string }) {
  return createElement(
    "svg",
    { className: props.className, width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    createElement("path", {
      d: "M3.8 6.2 8 10.4l4.2-4.2",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
    }),
  )
}
