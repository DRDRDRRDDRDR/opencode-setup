const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const web = require("./web.js")
const runtime = require("./embed-runtime.js")
const bundle = require("./embed-bundle.js")

const PROVIDER_NAMES = {
  codearts: "CodeArts", buddy: "CodeBuddy", workbuddy: "WorkBuddy", lobsterai: "LobsterAI",
  qoder: "Qoder", qodercn: "Qoder 中国版", trae: "TRAE", loomy: "Loomy", raccoon: "Raccoon",
  minimax: "MiniMax", minimaxintl: "MiniMax 国际版", zcode: "ZCode", officeace: "OfficeAce",
  cline: "Cline", gemini: "Gemini", accio: "Accio", aggregate: "聚合路由",
  "jet-hub-auto": "自动选号", opencode: "OpenCode",
}
const providerName = (id) => PROVIDER_NAMES[id] || id
// Inline raw script source into the embed document. Only the two HTML parser
// hazards need escaping; both occur solely inside JS string literals.
const inlineScript = (code) => code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")

function themeCss(dark) {
  if (dark) {
    return `:root {
  --dsw-alias-bg-layer-1: #1c1f24;
  --dsw-alias-bg-layer-2: #22262c;
  --dsw-alias-bg-layer-3: #272b32;
  --dsw-alias-bg-secondary: #23272e;
  --dsw-alias-bg-input: #16191d;
  --dsw-alias-bg-module-platform: #1c1f24;
  --dsw-alias-bg-danger: #3a1d1d;
  --dsw-alias-bg-error: #3a1d1d;
  --dsw-alias-bg-warn: #3a2e18;
  --dsw-alias-border-default: #30343b;
  --dsw-alias-border-l1: #2a2d33;
  --dsw-alias-border-l2: #30343b;
  --dsw-alias-border-l3: #2a2d33;
  --dsw-alias-border-secondary: #2a2d33;
  --dsw-alias-border-tertiary: #2a2d33;
  --dsw-alias-border-danger: #6d2a2a;
  --dsw-alias-label-primary: #e6e8eb;
  --dsw-alias-label-secondary: #b7bcc4;
  --dsw-alias-label-tertiary: #8a8f98;
  --dsw-alias-label-dimmed: #8a8f98;
  --dsw-alias-label-danger: #ff8a8a;
  --dsw-alias-label-error: #ff8a8a;
  --dsw-alias-label-primary-foreground: #ffffff;
  --dsw-alias-text-secondary: #b7bcc4;
  --dsw-alias-brand-primary: #4f8cff;
  --dsw-alias-button-primary-fill: #4f8cff;
  --dsw-alias-button-primary-hover: #3f7aea;
  --dsw-alias-primary: #4f8cff;
  --dsw-alias-primary-tint: rgba(79, 140, 255, 0.16);
  --dsw-alias-link: #7db0ff;
  --dsw-alias-interactive-bg-hover: rgba(255, 255, 255, 0.06);
  --dsw-alias-color-success: #6fd48a;
  --dsw-alias-color-success-light: #14301d;
  --dsw-alias-state-success-primary: #6fd48a;
  --dsw-alias-state-error-primary: #ff8a8a;
  --dsw-alias-state-warn-primary: #f0a56b;
  --dsw-alias-status-success: #6fd48a;
  --dsw-alias-status-info: #4f8cff;
  --dsw-alias-status-warning: #f0a56b;
  --dsw-alias-warning: #f0a56b;
  --jh-font: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
}`
  }
  return `:root {
  --jh-font: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
}`
}

function embedHtml(theme) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Providers Hub</title>
<style id="jh-base">${web.css}</style>
<style id="jh-theme">${theme}</style>
</head>
<body>
<div id="root"></div>
<script>${inlineScript(runtime)}</script>
<script>${web.prelude}</script>
<script>${inlineScript(bundle)}</script>
<script>${web.boot}</script>
</body>
</html>`
}

module.exports = plugin.defineWindow((ctx) => {
  const { Server, Embeds, Dialog, Theme, Workspace, System, Toast } = ctx.services
  const changed = ctx.CreateSignal()
  let disposed = false
  let embedId = ""
  let opening = false
  let failed = ""
  let autoOpened = false
  ctx.Disposing.Connect(() => {
    disposed = true
  })

  async function rpc(method, input) {
    if (disposed) throw new Error("已关闭")
    const response = await Server.RpcAsync("providers-hub", method, input || {}, { server: "local" })
    if (!response.ok || !response.json) throw new Error(`本机服务请求失败 ${response.status}`)
    return response.json.output ?? response.json
  }

  async function call(method, payload) {
    const { result } = await rpc("call", { method, payload: payload || {} })
    const reply = result && result.result !== undefined ? result.result : result
    if (!reply || reply.ok !== true) throw new Error(`${method} 操作失败${reply && reply.error ? `：${reply.error.message || reply.error.code || ""}` : ""}`)
    return reply.value
  }

  function deliver(message) {
    if (!embedId || disposed) return
    try {
      Embeds.PostMessage(embedId, message)
    } catch {}
  }

  function pushTheme() {
    deliver({ kind: "theme", css: themeCss(Theme.IsDark()) })
  }

  async function onRpc(id, method, payload) {
    try {
      const value = await call(method, payload)
      deliver({ kind: "rpcReply", id, ok: true, value })
    } catch (error) {
      deliver({ kind: "rpcReply", id, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async function onSave(id, name, content) {
    let ok = false
    try {
      ok = await Workspace.SaveFileAsAsync(String(name || "export.txt"), String(content == null ? "" : content))
    } catch (error) {
      Toast.Error("保存失败", error instanceof Error ? error.message : String(error))
    }
    deliver({ kind: "saveReply", id, ok })
  }

  async function onPickFile(id, extensions, title) {
    try {
      const files = await Workspace.PickFileAsync({ extensions: Array.isArray(extensions) && extensions.length ? extensions : ["json"], title: title || "选择文件" })
      if (!files || !files.length) {
        deliver({ kind: "pickReply", id, ok: false, cancelled: true })
        return
      }
      const path = files[0]
      const name = String(path).split(/[\\/]/).pop() || "file.json"
      let text = ""
      try {
        const read = await rpc("readFile", { path })
        text = read && typeof read.text === "string" ? read.text : ""
      } catch (error) {
        // Workspace.ReadFileAsync only reads inside the active workspace; a
        // file picked from anywhere else goes through the hub's readFile RPC.
        const fallback = await Workspace.ReadFileAsync(path).catch(() => null)
        if (!fallback || typeof fallback.text !== "string") throw error
        text = fallback.text
      }
      deliver({ kind: "pickReply", id, ok: true, cancelled: false, name, text })
    } catch (error) {
      deliver({ kind: "pickReply", id, ok: false, cancelled: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  Embeds.Message.Connect((id, payload) => {
    if (id !== embedId || !payload || typeof payload !== "object") return
    if (payload.kind === "ready") {
      pushTheme()
      return
    }
    if (payload.kind === "rpc" && typeof payload.id === "string") {
      void onRpc(payload.id, payload.method, payload.payload)
      return
    }
    if (payload.kind === "save" && typeof payload.id === "string") {
      void onSave(payload.id, payload.name, payload.content)
      return
    }
    if (payload.kind === "pickFile" && typeof payload.id === "string") {
      void onPickFile(payload.id, payload.extensions, payload.title)
      return
    }
    if (payload.kind === "openExternal" && typeof payload.url === "string" && /^https?:\/\//i.test(payload.url)) {
      try { System.OpenExternal(payload.url) } catch {}
      return
    }
    if (payload.kind === "log") {
      console.error(`[providers-hub] ${payload.message || ""}`)
    }
  })
  Embeds.Changed.Connect(() => {
    if (embedId && Embeds.State(embedId).status === "error") {
      failed = Embeds.State(embedId).error || "内嵌浏览器加载失败"
      changed.Fire()
    }
  })
  Theme.Changed.Connect(pushTheme)

  async function ensureEmbed() {
    if (embedId) return embedId
    if (!Embeds.Available()) throw new Error("当前构建没有可用的内嵌浏览器引擎")
    const id = await Embeds.CreateAsync({
      html: embedHtml(themeCss(Theme.IsDark())),
      title: "Providers Hub",
      width: 960,
      height: 640,
      backgroundColor: Theme.IsDark() ? "#1c1f24" : "#ffffff",
    })
    if (disposed) {
      Embeds.Close(id)
      throw new Error("已关闭")
    }
    embedId = id
    return id
  }

  async function openHub() {
    if (opening || disposed) return
    opening = true
    failed = ""
    changed.Fire()
    try {
      await ensureEmbed()
      if (disposed) return
      Dialog.Open("hub")
      pushTheme()
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error)
    } finally {
      opening = false
      if (!disposed) changed.Fire()
    }
  }

  ctx.AddDialog({
    id: "hub",
    title: "Providers Hub",
    size: "fullscreen",
    render: (view) => {
      try {
        return renderDialog(view)
      } catch (error) {
        return ui.col({ gap: 8, pad: 16, w: "full" }, [
          ui.text("Providers Hub 对话框渲染失败", { color: "status-danger", weight: "semibold" }),
          ui.text(String((error && error.stack) || error), { color: "text-weak", wrap: true }),
        ])
      }
    },
    onDismiss: () => {
      // Leave the Providers Hub page visible underneath with its reopen button.
    },
  })

  function renderDialog(view) {
    const state = embedId ? Embeds.State(embedId) : null
    const problem = failed || (state && state.status === "error" ? state.error || "内嵌浏览器加载失败" : "")
    if (problem) return ui.col({ gap: 10, pad: 16, w: "full" }, [
      ui.text("Providers Hub 界面加载失败", { weight: "semibold", color: "status-danger" }),
      ui.text(problem, { color: "text-weak", wrap: true }),
      ui.row({ gap: 8 }, [ui.button({ text: "重试", variant: "primary", onPress: () => void openHub() })]),
    ])
    if (!embedId) return ui.col({ center: true, grow: 1, w: "full", h: "full" }, [ui.text("正在打开原版 Jet Hub 界面…", { color: "text-weak" })])
    return ui.col({ grow: 1, w: "full", h: "full", gap: 0 }, [
      ui.dialogHeader({ title: "Providers Hub", description: "原版 Jet Hub 界面 · Esc 或右上角关闭", closeLabel: "关闭" }),
      ui.embed({ embed: embedId, w: "full", h: "full", grow: 1, radius: 0 }),
    ])
  }

  ctx.AddSettingsPage({
    id: "hub",
    title: "Providers Hub",
    description: "原版 Jet Hub 管理界面；识图在下方单独设置。",
    entries: [
      { id: "hub.jethub", title: "Jet Hub", keywords: "accounts credits gateway models aggregate backup usage network settings" },
      { id: "hub.vision", title: "识图", keywords: "vision image model luma" },
    ],
    render: (view, props) => {
      try {
        const target = props && props.target
        if (showVision === true || (showVision === null && target === "hub.vision")) return view.Memo("hub-vision", visionVersion(), () => renderVision(view))
        return view.Memo("hub-open", `${changed.Version()}:${embedId}:${failed}:${showVision}:${autoOpened}`, () => renderOpen())
      } catch (error) {
        return ui.col({ gap: 8, w: "full" }, [
          ui.text("Providers Hub 设置页渲染失败", { color: "status-danger", weight: "semibold" }),
          ui.text(String((error && error.stack) || error), { color: "text-weak", wrap: true }),
        ])
      }
    },
  })

  ctx.AddCommand({
    id: "manage",
    title: "管理 Providers Hub",
    run: () => {
      void openHub()
    },
  })

  function renderOpen() {
    // Opening the settings page opens the original Jet Hub interface in the
    // fullscreen dialog once; after the user closes it, the page keeps a
    // button to reopen. The task is scheduled outside render: a task created
    // while the page renders is dropped if the page is re-rendered before it
    // runs.
    if (!autoOpened && !opening && !failed && !Dialog.IsOpen("hub")) {
      autoOpened = true
      task.spawn(() => {
        if (!opening && !disposed && !failed && !Dialog.IsOpen("hub")) void openHub()
      })
    }
    const nodes = []
    if (failed) {
      nodes.push(ui.text("Providers Hub 界面加载失败", { weight: "semibold", color: "status-danger" }))
      nodes.push(ui.text(failed, { color: "text-weak", wrap: true }))
    }
    nodes.push(ui.row({ gap: 8, wrap: true }, [
      ui.button({ text: opening ? "正在打开…" : "打开原版 Jet Hub 界面", variant: "primary", disabled: opening, onPress: () => void openHub() }),
      ui.button({ text: "识图设置", onPress: () => { showVision = true; changed.Fire() } }),
    ]))
    nodes.push(ui.text("账号、积分、模型、聚合、网关、备份、用量与网络设置都在原版 Jet Hub 界面里。识图在设置页的「识图」条目中单独配置。", { color: "text-weak", wrap: true }))
    return ui.col({ gap: 12, w: "full" }, nodes)
  }

  // ---- Vision settings (the only page that stays native; the vendored
  // Jet Hub client has no vision tab). ----
  let vision = null
  let visionModels = []
  let visionError = ""
  let visionNotice = ""
  let visionBusy = false
  let visionLoaded = false
  let showVision = null
  const visionVersion = () => `${changed.Version()}:${visionLoaded}:${visionBusy}:${vision && vision.enabled}:${vision && vision.model}:${visionModels.length}`

  async function loadVision() {
    try {
      const state = await rpc("visionGet", {})
      vision = state.settings
      visionModels = (await rpc("visionModels", {})).models || []
      visionError = ""
    } catch (error) {
      visionError = error instanceof Error ? error.message : String(error)
    } finally {
      visionLoaded = true
      changed.Fire()
    }
  }

  async function applyVision(enabled, model) {
    if (visionBusy) return
    visionBusy = true
    visionNotice = ""
    changed.Fire()
    try {
      const result = await rpc("visionSet", { enabled, model })
      vision = result.settings
      visionNotice = "已应用，识图服务正在重启（几秒钟）。"
      visionError = ""
    } catch (error) {
      visionError = error instanceof Error ? error.message : String(error)
    } finally {
      visionBusy = false
      changed.Fire()
    }
  }

  function renderVision(view) {
    try {
      return renderVisionInner(view)
    } catch (error) {
      return ui.col({ gap: 8, w: "full" }, [
        ui.text("识图设置渲染失败", { color: "status-danger", weight: "semibold" }),
        ui.text(String(error && error.stack || error), { color: "text-weak", wrap: true }),
      ])
    }
  }

  function renderVisionInner(view) {
    if (!visionLoaded) {
      task.spawn(() => void loadVision())
      return ui.col({ gap: 12, w: "full" }, [
        ui.row({ gap: 8 }, [ui.button({ text: "返回", onPress: () => { showVision = false; changed.Fire() } })]),
        ui.text("正在读取识图设置…", { color: "text-weak" }),
      ])
    }
    const nodes = []
    nodes.push(ui.row({ gap: 8, wrap: true }, [
      ui.button({ text: "返回", onPress: () => { showVision = false; changed.Fire() } }),
      ui.button({ text: "重新读取", onPress: () => { visionLoaded = false; changed.Fire() } }),
    ]))
    if (visionError) nodes.push(ui.text(visionError, { color: "status-danger", wrap: true }))
    if (visionNotice) nodes.push(ui.text(visionNotice, { color: "status-success", wrap: true }))
    if (vision) {
      nodes.push(ui.settingsList({}, [
        ui.settingsRow({ id: "vision.enabled", title: "识图服务", description: "由 luma-mcp 调用本机网关完成；切换后 MCP 服务器会重启。" },
          ui.switch({ checked: !!vision.enabled, disabled: visionBusy, onChange: view.Handler(() => void applyVision(!vision.enabled, vision.model)) })),
        ui.settingsRow({ id: "vision.model", title: "当前识图模型", description: vision.model || "—" }),
      ]))
      const options = visionModels.map((item) => ({ value: item.id, label: `${providerName(item.provider)} · ${item.name || item.id}` }))
      if (options.length > 0) {
        nodes.push(ui.col({ gap: 6, w: "full" }, [
          ui.text("切换模型", { weight: "semibold" }),
          ui.row({ gap: 8, wrap: true, align: "center" }, [
            ui.select({ value: vision.model, options, disabled: visionBusy, onChange: view.Handler((event) => void applyVision(true, event.value)) }),
            ui.button({ text: "刷新模型列表", disabled: visionBusy, onPress: view.Handler(() => { visionLoaded = false; changed.Fire() }) }),
          ]),
        ]))
      }
    }
    return ui.col({ gap: 12, w: "full" }, nodes)
  }
})
