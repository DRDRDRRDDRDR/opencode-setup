import { Retc } from "../rpc.ts"

type Entry = {
  zh: string
  status: string
  original: boolean
}

type PluginContext = {
  client: { rpc: (contract: any) => any }
  sessions: { current: () => { id: string } | undefined }
}

/**
 * 时间线里思考块的锚点。
 *
 * 旧版只认 `[data-component="reasoning-part"] [data-timeline-part-id]`，但桌面端把思考块
 * 渲染成「可折叠容器 + reasoning-part-run + 若干 part」，容器打开、内容挂载的时机都不固定，
 * 一旦结构有变就整片匹配不到。这里改成两条互补的锚点：
 *   1. part id 本身带 `:reasoning:` 段（server 侧拼的 `${messageID}:reasoning:${ordinal}`）；
 *   2. 旧结构里的 reasoning-part 容器，作为兜底。
 */
const REASONING = '[data-timeline-part-id*=":reasoning:"], [data-component="reasoning-part"] [data-timeline-part-id]'

const MARK = "data-retc-translated"
const STYLE_ID = "retc-inline-style"

/** 轻量渲染：保留代码块、行内代码、粗体，其余按原始换行显示。 */
function prose(text: string) {
  const frag = document.createDocumentFragment()
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(text))) {
    if (match.index > last) frag.appendChild(document.createTextNode(text.slice(last, match.index)))
    if (match[1] !== undefined) {
      const code = document.createElement("code")
      code.textContent = match[1]
      frag.appendChild(code)
    } else {
      const strong = document.createElement("strong")
      strong.textContent = match[2]
      frag.appendChild(strong)
    }
    last = re.lastIndex
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)))
  return frag
}

function renderRich(container: HTMLElement, text: string) {
  container.replaceChildren()
  const fence = /```([^\n`]*)\n?([\s\S]*?)```/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = fence.exec(text))) {
    if (match.index > last) container.appendChild(prose(text.slice(last, match.index)))
    const pre = document.createElement("pre")
    pre.className = "retc-inline-code"
    const code = document.createElement("code")
    code.textContent = match[2].replace(/\n$/, "")
    pre.appendChild(code)
    container.appendChild(pre)
    last = fence.lastIndex
  }
  if (last < text.length) container.appendChild(prose(text.slice(last)))
  if (!container.firstChild) container.appendChild(prose(text))
}

/**
 * 用一条全局样式隐藏原文，而不是给 markdown 节点写 inline style。
 * 思考块流式更新时桌面端会重新渲染（甚至换掉 markdown 节点），inline style 会被覆盖，
 * 表现为「原文又冒出来、和译文重复」；挂在 part 上的属性则由浏览器持续生效。
 */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement("style")
  style.id = STYLE_ID
  style.textContent = [
    `[${MARK}] [data-component="markdown"] { display: none !important; }`,
    // 折叠容器折叠时正文本身就被收起了，这里只兜底“容器上打了标记但正文在别处”的情况。
    `[${MARK}] [data-slot="reasoning-part-run"] [data-component="markdown"] { display: none !important; }`,
  ].join("\n")
  ;(document.head ?? document.documentElement).appendChild(style)
}

/**
 * 原地替换思考内容：
 * 服务端（retc）把 reasoning 翻译好后通过 RPC 事件推过来，这里按 partID 找到桌面端
 * 时间线里对应的思考块，把英文正文隐藏、把中文译文插到同一个位置，并在块尾提供
 * “查看原文 / 显示译文”切换。不写会话、不改上下文，只动渲染层。
 *
 * 除了实时事件，还会用 `history` 补齐历史译文：打开旧会话时没有实时事件，
 * 只靠事件的话整段旧思考永远是原文。
 */
export function createInline(ctx: PluginContext) {
  const entries = new Map<string, Entry>()
  const boxes = new Map<string, HTMLElement>()
  const hydrated = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const logged = new Set<string>()

  const rpc = () => ctx.client.rpc(Retc as any) as any

  const schedule = () => {
    if (disposed || timer) return
    timer = setTimeout(() => {
      timer = undefined
      sync()
    }, 120)
  }

  const toggle = (part: HTMLElement, id: string, box: HTMLElement, button: HTMLButtonElement) => {
    const entry = entries.get(id)
    if (!entry) return
    entry.original = !entry.original
    if (entry.original) part.removeAttribute(MARK)
    else part.setAttribute(MARK, "")
    box.style.display = entry.original ? "none" : ""
    button.textContent = entry.original ? "显示译文" : "查看原文"
  }

  const apply = (part: HTMLElement, id: string, entry: Entry) => {
    const markdown = part.querySelector('[data-component="markdown"]') as HTMLElement | null
    // 思考块折叠时内容根本没挂载，这时候插入译文会在折叠区外面单独展开，等展开再说。
    if (!markdown) return

    // 时间线的节点会被复用：清掉属于旧 partID 的译文，避免串行显示。
    part.querySelectorAll('[data-retc-inline]').forEach((node) => {
      if (node.getAttribute("data-retc-for") !== id) node.remove()
    })

    let box = boxes.get(id)
    if (!box || !box.isConnected || box.parentElement !== part) {
      box?.remove()
      box = document.createElement("div")
      box.setAttribute("data-retc-inline", "")
      box.setAttribute("data-retc-for", id)

      const text = document.createElement("div")
      text.className = "retc-inline-text"

      const button = document.createElement("button")
      button.type = "button"
      button.className = "retc-inline-toggle"
      button.textContent = "查看原文"
      button.addEventListener("click", (event) => {
        event.preventDefault()
        event.stopPropagation()
        toggle(part, id, box!, button)
      })

      box.appendChild(text)
      box.appendChild(button)
      part.appendChild(box)
      boxes.set(id, box)
    }

    const text = box.querySelector(".retc-inline-text") as HTMLElement | null
    if (text && text.dataset.zh !== entry.zh) {
      text.dataset.zh = entry.zh
      renderRich(text, entry.zh)
    }
    box.setAttribute("data-status", entry.status)
    box.style.display = entry.original ? "none" : ""
    if (entry.original) part.removeAttribute(MARK)
    else part.setAttribute(MARK, "")

    const button = box.querySelector(".retc-inline-toggle") as HTMLButtonElement | null
    if (button) button.textContent = entry.original ? "显示译文" : "查看原文"
  }

  /** 从服务端历史里补齐译文（同一会话 5 秒内不重复拉）。 */
  const hydrate = async (sessionID: string, force = false) => {    if (disposed || !sessionID) return
    const at = hydrated.get(sessionID) ?? 0
    if (!force && Date.now() - at < 5000) return
    hydrated.set(sessionID, Date.now())
    try {
      const result = await rpc().history({ sessionID })
      const list: any[] = Array.isArray(result?.entries) ? result.entries : []
      let changed = false
      for (const item of list) {
        const id = item?.id
        const text = item?.text
        if (typeof id !== "string" || !id || typeof text !== "string" || !text.trim()) continue
        const previous = entries.get(id)
        // 实时译文正在生成时不要被旧历史盖掉。
        if (previous && (previous.zh === text || previous.status === "live")) continue
        entries.set(id, { zh: text, status: "done", original: previous?.original ?? false })
        changed = true
      }
      if (changed) schedule()
    } catch {}
  }

  const sync = () => {
    if (disposed) return
    ensureStyle()

    // 打开旧会话时没有实时事件，用当前会话的历史兜底。
    try {
      const session = ctx.sessions.current()
      if (session?.id) void hydrate(session.id)
    } catch {}

    const live = new Set<string>()
    let matched = 0
    let unknown = 0
    document.querySelectorAll<HTMLElement>(REASONING).forEach((part) => {
      const id = part.dataset.timelinePartId
      if (!id) return
      live.add(id)
      const entry = entries.get(id)
      if (!entry || !entry.zh.trim()) {
        unknown++
        part.removeAttribute(MARK)
        const stale = boxes.get(id)
        if (stale?.isConnected) stale.remove()
        boxes.delete(id)
        return
      }
      matched++
      apply(part, id, entry)
    })

    // 每个 part 只在第一次成功挂载时打一条，方便在 Desktop 的 renderer.log 里核对，且不随流式输出刷屏。
    const fresh: string[] = []
    for (const id of live) {
      if (!logged.has(id) && entries.get(id)?.zh.trim()) {
        logged.add(id)
        fresh.push(id)
      }
    }
    if (fresh.length) {
      const id = fresh[fresh.length - 1]
      const part = document.querySelector<HTMLElement>(`[data-timeline-part-id="${id}"]`)
      const md = part?.querySelector('[data-component="markdown"]') as HTMLElement | null
      console.info(
        `[retc] inline first=${fresh.length} matched=${matched} unknown=${unknown} entries=${entries.size} ` +
          `mark=${part?.hasAttribute(MARK)} mdDisplay=${md ? getComputedStyle(md).display : "-"}`,
      )
    }

    // 被卸载或复用的块不再保留 DOM 引用，避免滚动很久后越积越多。
    for (const [id, box] of boxes) {
      if (live.has(id) && box.isConnected) continue
      if (box.isConnected) box.remove()
      boxes.delete(id)
    }
  }

  ensureStyle()
  const observer = new MutationObserver(schedule)
  const root = document.body ?? document.documentElement
  observer.observe(root, { childList: true, subtree: true, characterData: true })

  const off = rpc().events.on("reasoning", (event: any) => {
    const data = event?.data ?? event
    const id = data?.partID
    if (typeof id !== "string" || !id) return
    const zh = typeof data.text === "string" ? data.text : ""
    if (!zh.trim()) return
    const previous = entries.get(id)
    const status = typeof data.status === "string" ? data.status : "live"
    entries.set(id, { zh, status, original: previous?.original ?? false })
    if (typeof data.sessionID === "string" && status === "done") void hydrate(data.sessionID, true)
    schedule()
  })

  schedule()

  return () => {
    disposed = true
    if (timer) clearTimeout(timer)
    observer.disconnect()
    off?.()
    for (const box of boxes.values()) box.remove()
    boxes.clear()
    entries.clear()
    document.getElementById(STYLE_ID)?.remove()
  }
}
