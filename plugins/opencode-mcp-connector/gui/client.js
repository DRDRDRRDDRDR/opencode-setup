/** @param {ServerResponse} response */
function checked(response) {
  if (!response.ok) throw new Error(response.json?.message || response.error || `HTTP ${response.status}`)
  return response.json
}

// Pin every step of an action to the server that supplied the original view.
/** @param {WindowContext} ctx */
function client(ctx) {
  const { Server, Servers, I18n, System, Toast } = ctx.services
  const server = Servers.Current()
  const options = server ? { server } : {}
  const request = async (method, path, body = undefined) =>
    checked(await Server.RequestAsync(method, path, body, options))

  async function rpc(method, input = {}) {
    const result = checked(await Server.RpcAsync(ctx.id, method, input, options))
    // HTTP returns { output }; some hosts expose the already unwrapped payload.
    return result.output ?? result
  }

  async function authorize(id) {
    const base = `/api/integration/${Server.EncodeUri(id)}`
    const integration = (await request("GET", base)).data
    const method = integration.methods.find((item) => item.type === "oauth")
    if (!method) throw new Error(I18n.T("connector.oauth.unavailable"))
    const path = `${base}/connect/oauth`
    const attempt = (await request("POST", path, { methodID: method.id })).data
    if (!attempt?.attemptID || !/^https?:\/\//i.test(attempt.url)) throw new Error(I18n.T("connector.oauth.unavailable"))
    System.OpenExternal(attempt.url)
    Toast.Info(I18n.T("toast.login"))
    const statusPath = `${path}/${Server.EncodeUri(attempt.attemptID)}`
    // OpenCode owns the MCP PKCE callback. Do not read, store or log its tokens.
    for (let i = 0; i < 300; i++) {
      await task.wait(1)
      const state = (await request("GET", statusPath)).data
      if (state.status === "complete") return
      if (state.status !== "pending") throw new Error(state.message || I18n.T("connector.oauth.unavailable"))
    }
    await request("DELETE", statusPath)
    throw new Error(I18n.T("connector.oauth.timeout"))
  }

  async function connect(name, oauth) {
    // A just-installed server can be absent until the MCP registry finishes reloading.
    if (oauth) {
      let id
      for (let i = 0; i < 4; i++) {
        const servers = (await request("GET", "/api/mcp")).data
        id = servers.find((item) => item.name === name)?.integrationID
        if (id) break
        if (i < 3) await task.wait((i + 1) / 2)
      }
      if (!id) throw new Error(I18n.T("connector.oauth.unavailable"))
      await authorize(id)
    }
    const path = `/api/experimental/mcp/${Server.EncodeUri(name)}/connect`
    for (let i = 0; i < 4; i++) {
      const response = await Server.RequestAsync("POST", path, undefined, options)
      if (response.status !== 404 || i === 3) return checked(response)
      await task.wait((i + 1) / 2)
    }
  }
  return { rpc, connect, server }
}

module.exports = { client }
