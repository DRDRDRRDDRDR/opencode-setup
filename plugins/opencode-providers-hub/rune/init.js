const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server")
  const workspace = ctx.GetService("Workspace")
  const changed = ctx.CreateSignal()
  let busy = false, disposed = false, notice = "", confirm = null
  let data = null, provider = "", page = "账号", offset = 0
  ctx.Disposing.Connect(() => { disposed = true })

  // Never forward local management actions or a local backup to a paired server.
  async function rpc(method, input = {}) {
    if (disposed) throw new Error("已关闭")
    const response = await server.RpcAsync("providers-hub", method, input, { server: "local" })
    if (!response.ok || !response.json) throw new Error(`本机服务请求失败 ${response.status}`)
    return response.json.output ?? response.json
  }
  async function call(method, payload = {}) {
    const { result } = await rpc("call", { method, payload })
    const reply = result?.result ?? result
    if (reply?.ok !== true) throw new Error(`${method} 操作失败`)
    return reply.value
  }
  async function load() {
    const { order } = await call("provider.getOrder")
    if (!order.includes(provider)) provider = order[0] || ""
    const next = { order }
    if (page === "视觉") {
      next.vision = await rpc("visionGet")
      next.models = (await rpc("visionModels")).models
    } else if (page === "偏好") {
      next.search = (await call("nativeSearch.getEnabled")).enabled
      next.balance = (await call("sessionBalance.getEnabled")).enabled
      next.daily = (await call("usage.autoCheckin")).autoCheckin?.enabled
      next.active = (await call("aggregate.activeProvider")).provider
    } else if (page === "备份") {
      next.count = (await call("backup.status")).accounts
    } else if (page === "网关") {
      const { enabled, running, address } = await call("gateway.getEnabled")
      next.gateway = { enabled, running, address }
    } else if (provider) {
      if (page === "账号") {
        next.status = (await call("provider.status", { providers: [provider] })).statuses[provider]
        next.accounts = (await call("account.list", { provider })).accounts
      } else if (page === "模型") next.models = (await call("model.list", { provider })).models
      else next.credits = (await call("credits.balances", { provider, force: true })).accounts
    }
    data = next
  }
  async function run(action) {
    if (busy || disposed) return
    busy = true
    notice = ""
    confirm = null
    changed.Fire()
    try {
      if (action) await action()
      await load()
    } catch (e) {
      data = null
      notice = e instanceof Error ? e.message : "加载失败，请重试"
    } finally {
      busy = false
      if (!disposed) changed.Fire()
    }
  }
  async function login() {
    const { accountId } = await call("account.create", { provider, mode: "browser" })
    if (!accountId) throw new Error("登录未启动")
    let opened = ""
    for (let i = 0; i < 120 && !disposed; i++) {
      await task.wait(2.5)
      const poll = await call("login.poll", { accountId, provider })
      if (poll.error || poll.success === false) throw new Error("登录失败")
      if (poll.done) return
      if (poll.loginUrl && poll.loginUrl !== opened && poll.loginUrl.startsWith("https://")) {
        opened = poll.loginUrl
        ctx.GetService("System").OpenExternal(opened)
      }
    }
    throw new Error("登录超时")
  }
  async function importBackup(mode) {
    const files = await workspace.PickFileAsync({ extensions: ["json"] })
    if (!files?.length) return
    const file = await workspace.ReadFileAsync(files[0])
    if (!file.text) throw new Error("备份读取失败")
    let payload
    try { payload = JSON.parse(file.text) } catch { throw new Error("请选择有效的 JSON 备份") }
    const result = await call("backup.import", { payload, mode })
    notice = `已导入 ${result.accountsImported} 个账号`
  }
  function render() {
    const label = (s) => ui.text(String(s), { wrap: true, w: "full" })
    const row = (...children) => ui.row({ gap: 6, wrap: true, w: "full" }, children)
    const button = (text, action, pressed = false) => ui.button({ text, pressed, disabled: busy, onPress: () => run(action) })
    const ask = (text, description, action) => ui.button({ text, disabled: busy, onPress: () => {
      confirm = { description, action }
      changed.Fire()
    } })
    const box = (children) => ui.col({ gap: 10, w: "full" }, children)
    if (confirm) return box([label(confirm.description), row(button("确认", confirm.action), button("取消", null))])
    const nodes = [row(button(busy ? "请求中…" : "刷新本机 Hub", null), ...["账号", "模型", "积分", "视觉", "偏好", "网关", "备份"].map(
      (name) => button(name, () => { page = name; offset = 0 }, name === page)
    ))]
    if (notice) nodes.push(label(notice))
    if (!data || busy) return box(nodes)
    if (["账号", "模型", "积分"].includes(page)) {
      nodes.push(row(...data.order.map((id) => button(id, () => { provider = id; offset = 0 }, provider === id))))
      if (!provider) nodes.push(label("暂无供应商"))
    }
    if (data.accounts) {
      const closed = data.status.closed
      nodes.push(row(button(closed ? "启用供应商" : "停用供应商", () => call("provider.setEnabled", { provider, enabled: closed })),
        button("添加账号", login), button("全部复测", () => call("account.retestAll", { provider }))))
      data.accounts.forEach((a, i) => {
        const accountId = a.id
        const move = (delta) => {
          const orderedIds = data.accounts.map((item) => item.id)
          orderedIds.splice(i, 1)
          orderedIds.splice(i + delta, 0, accountId)
          return call("account.reorder", { provider, orderedIds })
        }
        const actions = [button(a.enabled ? "停用" : "启用", () => call("account.update", { accountId, patch: { enabled: !a.enabled } })),
          button("刷新", () => call("account.refresh", { accountId })), button("测试", () => call("account.test", { accountId })),
          button("复测", () => call("account.retest", { accountId })), button("重置", () => call("account.reset", { accountId }))]
        if (i > 0) actions.push(button("上移", () => move(-1)))
        if (i + 1 < data.accounts.length) actions.push(button("下移", () => move(1)))
        const name = a.nickname || accountId
        actions.push(ask("删除", `删除 ${name} 和关联凭据？`, () => call("account.delete", { accountId })))
        nodes.push(label(name), row(...actions))
      })
    }
    if (data.credits) {
      nodes.push(button("全部签到", () => call("credits.claimAll")))
      for (const a of data.credits) nodes.push(label(`${a.nickname || a.accountId} · ${a.balance?.total ?? "—"} 积分`))
    }
    if (data.vision) {
      const { enabled, model } = data.vision.settings
      nodes.push(label(`当前视觉模型 · ${model}`), button(enabled ? "关闭视觉" : "启用视觉", () => rpc("visionSet", { enabled: !enabled })))
    }
    if (data.models) {
      const models = data.models
      if (offset >= models.length) offset = 0
      for (const m of models.slice(offset, offset + 20)) {
        nodes.push(data.vision ? button(m.name || m.id, () => rpc("visionSet", { model: m.id }), m.id === data.vision.settings.model)
          : row(button(m.disabled ? "启用" : "停用", () => call("model.setDisabled", { provider, modelId: m.id, disabled: !m.disabled })), ui.text(m.name || m.id)))
      }
      if (offset) nodes.push(button("上一页", () => { offset -= 20 }))
      if (models.length > offset + 20) nodes.push(button("下一页", () => { offset += 20 }))
    }
    if (page === "偏好") {
      nodes.push(label(`当前轮换供应商 · ${data.active || "—"}`), row(
        button("原生搜索", () => call("nativeSearch.setEnabled", { enabled: !data.search }), !!data.search),
        button("会话余额", () => call("sessionBalance.setEnabled", { enabled: !data.balance }), !!data.balance),
        button("自动签到", () => call("usage.autoCheckin", { enabled: !data.daily }), !!data.daily),
        button("按到期时间轮换", () => call("aggregate.setOrderMode", { mode: "expiry" })),
        button("手动轮换", () => call("aggregate.setOrderMode", { mode: "manual" }))))
    }
    if (data.gateway) {
      const g = data.gateway
      nodes.push(label(g.running ? `运行中 · ${g.address?.host}:${g.address?.port}` : "已停止"),
        ask(g.enabled ? "关闭网关" : "开启网关", "切换本机网关可能中断正在进行的模型请求，继续？", () => call("gateway.setEnabled", { enabled: !g.enabled })))
    }
    if (page === "备份") nodes.push(label(`${data.count} 个账号`), row(
      ask("导出", "备份可能包含凭据，请保存在本机私有目录。继续？", async () => {
        const backup = await call("backup.export")
        notice = await workspace.SaveFileAsAsync("hub-backup.json", JSON.stringify(backup.payload)) ? "已导出" : "已取消"
      }), button("合并导入", () => importBackup("merge")), ask("替换导入", "选择文件后将覆盖现有账号，继续？", () => importBackup("replace"))))
    return box(nodes)
  }
  ctx.AddSettingsPage({ id: "hub", title: "Providers Hub", render })
  ctx.AddCommand({ id: "manage", title: "管理 Providers Hub", run: () => {
    ctx.GetService("Layout").OpenSettings("hub")
    return run(null)
  } })
})
