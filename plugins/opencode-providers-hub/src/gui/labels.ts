/**
 * Display-layer wording for the vendored Jet Hub client.
 *
 * The upstream bundle was written for its original host and its user-facing
 * strings still say "DSH" — restart hints, empty-state notes, the ledger's
 * channel tooltip. They are wrong here: this is OpenCode, and telling the user
 * to "restart DSH" sends them to an app they may not even have installed.
 *
 * Only rendered text is rewritten. The bundle's logic is untouched, and the
 * gateway environment variables (`DSH_OPENAI_GATEWAY_*`,
 * `DSH_BUDDY_EXPIRING_WINDOW_DAYS`, …) keep their real names: `\bDSH\b` does
 * not match inside `DSH_…`, because `_` is a word character.
 */

const PATTERN = /\bDSH\b/g

function rewrite(value: string): string {
  return value.replace(PATTERN, "OpenCode")
}

const ATTRIBUTES = ["title", "placeholder", "aria-label"] as const

// Text inside these is either code the user copies or a live value; leave it.
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"])

function patchNode(node: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.nodeValue
    if (text && text.includes("DSH")) {
      const parent = node.parentElement
      if (parent && SKIP_TAGS.has(parent.tagName)) return
      node.nodeValue = rewrite(text)
    }
    return
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return
  const element = node as Element

  if (SKIP_TAGS.has(element.tagName)) return

  for (const attribute of ATTRIBUTES) {
    const current = element.getAttribute(attribute)
    if (current && current.includes("DSH")) element.setAttribute(attribute, rewrite(current))
  }

  for (const child of Array.from(element.childNodes)) patchNode(child)
}

/**
 * Rewrite existing text and keep doing so for content React renders later.
 * Returns a disposer.
 */
export function installLabelTranslation(root: HTMLElement): () => void {
  patchNode(root)

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        const element = record.target as Element
        const attribute = record.attributeName
        if (attribute && (ATTRIBUTES as readonly string[]).includes(attribute)) {
          const current = element.getAttribute(attribute)
          if (current && current.includes("DSH")) element.setAttribute(attribute, rewrite(current))
        }
        continue
      }
      for (const node of Array.from(record.addedNodes)) patchNode(node)
      if (record.type === "characterData" && record.target.nodeType === Node.TEXT_NODE) {
        patchNode(record.target)
      }
    }
  })

  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRIBUTES],
  })

  return () => observer.disconnect()
}
