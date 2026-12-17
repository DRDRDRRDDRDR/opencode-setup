const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const createStyle = require("./style")

/** @typedef {{ id: string, text: string, at: number, model: string }} Entry */
/** @typedef {{ providerID: string, id: string, name: string }} Model */

/** @param {Model[]} models */
function choices(models) {
  const priority = ["free", "zhipuai", "opencode-go", "opencode", "deepseek", "ollama"]
  /** @param {string} provider */
  const rank = provider => priority.includes(provider) ? priority.indexOf(provider) : priority.length
  return models.slice().sort((a, b) => rank(a.providerID) - rank(b.providerID)
    || a.providerID.localeCompare(b.providerID) || a.name.localeCompare(b.name))
    .map(m => ({ value: `${m.providerID}/${m.id}`, label: `${m.providerID} · ${m.name}` }))
}

module.exports = plugin.defineWindow(ctx => {
  const layout = ctx.GetService("Layout")
  const server = ctx.GetService("Server")
  const sessions = ctx.GetService("Sessions")
  const changed = ctx.CreateSignal()
  const style = createStyle(ctx)
  const title = "思考译文"
  const eventName = "rpc.retc.reasoning"

  /** @param {Session} session */
  function newState(session) {
    return {
      session, status: "idle", text: "", partID: "", received: false,
      entries: /** @type {Entry[]} */ ([]), expanded: new Set(), collapsed: new Set(),
      page: "live", model: "", options: /** @type {UiSelectOption[]} */ ([]),
      catalog: false, saving: false, loadError: false, modelError: "",
    }
  }
  /** @typedef {ReturnType<typeof newState>} State */
  /** @type {State | undefined} */
  let current

  /** @param {State} state @param {string} method @param {object} input */
  async function rpc(state, method, input) {
    const { serverId } = state.session
    const res = await server.RpcAsync("retc", method, input, {
      server: serverId, directory: sessionServer(serverId) ? state.session.directory : undefined,
    })
    if (!res.ok || !res.json) throw new Error(method)
    return res.json.output ?? res.json
  }

  /** @param {State} state */
  function loadModels(state) {
    if (state.catalog) return
    state.catalog = true
    task.defer(async () => {
      try {
        const settings = await rpc(state, "getSettings", {})
        state.model = settings.model
        state.options = choices((await rpc(state, "models", {})).models)
      } catch {
        state.modelError = "模型列表加载失败"
      }
      if (current === state) changed.Fire()
    })
  }

  /** @param {State} state @param {string | undefined} value */
  async function selectModel(state, value) {
    if (state !== current || state.saving || !value || value === state.model) return
    state.saving = true
    state.modelError = ""
    changed.Fire()
    try {
      if (!(await rpc(state, "setSettings", { model: value })).ok) throw new Error("setSettings")
      state.model = value
    } catch {
      state.modelError = "模型保存失败"
    } finally {
      state.saving = false
      if (current === state) changed.Fire()
    }
  }

  /** @param {Session | undefined | null} session */
  function route(session) {
    current = session ? newState(session) : undefined
    changed.Fire()
    const state = current
    if (!session || !state) return
    const input = { sessionID: session.id }
    if (layout.PanelState("main", session.id) !== "closed") loadModels(state)
    for (const method of ["snapshot", "history"]) {
      task.spawn(async () => {
        try {
          const result = await rpc(state, method, input)
          if (state !== current) return
          if (method === "snapshot") {
            if (state.received) return
            state.status = result.status
            state.text = result.text
          } else {
            // Keep completions that arrived while history was in flight, newest first.
            const seen = new Set(state.entries.map(entry => entry.id))
            state.entries = state.entries.concat(result.entries.filter((/** @type {Entry} */ entry) => !seen.has(entry.id))).slice(0, 50)
          }
          if (!state.received && state.status === "done" && state.entries[0]?.text === state.text) {
            state.partID = state.entries[0].id
          }
        } catch {
          state.loadError = true
        }
        if (current === state) changed.Fire()
      })
    }
  }

  server.OnEvent(eventName).Connect(event => {
    const state = current
    const data = event.data
    if (!state || event.type !== eventName || event.serverId !== state.session.serverId
      || data?.sessionID !== state.session.id || typeof data.partID !== "string"
      || typeof data.text !== "string" || typeof data.status !== "string") return
    state.received = true
    state.partID = data.partID
    state.status = data.status
    state.text = [data.stable, data.preview].filter(Boolean).join("\n\n") || data.text
    if (data.status === "done" && state.text.trim()) {
      const entry = { id: data.partID, text: state.text, at: Date.now(), model: data.model }
      state.entries = [entry, ...state.entries.filter(item => item.id !== entry.id)].slice(0, 50)
    }
    changed.Fire()
  })
  /** @param {string} serverId */
  function sessionServer(serverId) { return serverId !== "local" && serverId !== "" }
  sessions.RoutedChanged.Connect(route)
  server.Connected.Connect(connected => { if (connected) route(sessions.Routed()) })
  route(sessions.Routed())

  /** @param {Set<string>} set @param {string} id */
  function toggle(set, id) {
    if (set.has(id)) set.delete(id)
    else set.add(id)
    changed.Fire()
  }

  /** @param {State} state */
  function history(state) {
    const older = state.entries.filter(entry => entry.id !== state.partID)
    if (!older.length) return [ui.text("还没有历史译文")]
    return older.map(entry => {
      const summary = entry.text.replace(/\s+/g, " ").slice(0, 28)
      const time = new Date(entry.at).toTimeString().slice(0, 8)
      return ui.col({ key: entry.id, gap: 6 }, [
        ui.button({ text: `${time} · ${summary}`, help: entry.model, onPress: () => toggle(state.expanded, entry.id) }),
        state.expanded.has(entry.id) && style.content(entry.text, true),
      ])
    })
  }

  /** @param {State} state */
  function panel(state) {
    const { model, page, status, text } = state
    const unknown = model && !state.options.some(option => option.value === model)
    /** @param {string} target @param {string} label */
    const nav = (target, label) => ui.button({ text: page === target ? "返回" : label, size: "small", onPress: () => {
      state.page = page === target ? "live" : target
      changed.Fire()
    } })
    const error = state.modelError || (state.loadError ? "部分译文加载失败" : "")
    return ui.col({ w: "full", h: "full", pad: 10, gap: 8 }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.select({ label: "翻译模型", value: model, help: model, grow: 1, minW: 0, shrink: true,
          placeholder: "加载模型…", disabled: state.saving || !state.options.length,
          options: unknown ? [{ value: model, label: model }, ...state.options] : state.options,
          onChange: event => selectModel(state, event.value) }),
        nav("history", "历史"), nav("style", "样式"),
      ]),
      error && ui.row({ gap: 6 }, [ui.text(error, { color: "status-danger" }),
        ui.button({ text: "重试", size: "small", onPress: () => route(sessions.Routed()) })]),
      status === "error" && ui.text("翻译失败，请检查模型和额度", { color: "status-danger" }),
      ui.col({ key: `${state.session.id}:${page}`, grow: 1, minH: 0, gap: 8, scrollY: true,
        stickBottom: page === "live" }, page === "history" ? history(state) : page === "style" ? style.controls() : [
          status === "live" && ui.text("翻译中…", { color: "text-weak" }),
          text ? style.content(text, status === "done") : status === "idle" && ui.text("等待思考…"),
        ]),
    ])
  }

  ctx.AddCommand({ id: "toggle", title: `retc: ${title}`, group: "Retc", section: "session", requiresSession: true,
    run: () => layout.TogglePanel("main") })
  ctx.AddMenuItem({ menu: "session.panel", id: "open", title, keybind: "retc.toggle",
    opened: id => layout.PanelState("main", id) !== "closed", run: () => layout.OpenPanel("main") })
  ctx.AddPanel({ id: "main", title, fallback: true, launcher: false,
    mobile: { title, order: 50, kind: "menu" },
    onFocus(props) {
      if (current && props.sessionId === current.session.id) loadModels(current)
    },
    render(view, props) {
      const state = current
      if (!state || props.sessionId !== state.session.id) return null
      loadModels(state)
      return view.Memo("panel", `${props.sessionId}:${changed.Version()}:${style.version()}`, () => panel(state))
    },
  })

  // Rune exposes a message footer but no renderer override for a reasoning part.
  ctx.AddSlot({ id: "translation", at: "session.message.footer", render(view, props) {
    const state = current
    const id = props.messageId
    if (!state || !id || state.session.id !== props.sessionId) return null
    return view.Memo(`footer:${id}`, `${props.sessionId}:${changed.Version()}:${style.version()}`, () => {
      const prefix = `${id}:reasoning:`
      const parts = state.entries.filter(entry => entry.id.startsWith(prefix))
      if (state.partID.startsWith(prefix) && state.text && !parts.some(entry => entry.id === state.partID)) {
        parts.push({ id: state.partID, text: state.text, at: Date.now(), model: state.model })
      }
      if (!parts.length) return null
      parts.sort((a, b) => Number(a.id.slice(prefix.length)) - Number(b.id.slice(prefix.length)))
      const hidden = state.collapsed.has(id)
      return ui.col({ w: "full", gap: 4 }, [
        ui.button({ text: hidden ? "显示译文" : "收起译文", size: "small", variant: "ghost",
          onPress: () => toggle(state.collapsed, id) }),
        !hidden && style.content(parts.map(part => part.text).join("\n\n"), state.status !== "live" || !state.partID.startsWith(prefix)),
      ])
    })
  } })
})
