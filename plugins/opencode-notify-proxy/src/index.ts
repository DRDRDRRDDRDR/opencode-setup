import { Plugin } from "@opencode/plugin"

/**
 * opencode-notify-proxy
 *
 * 只给手机通知中继走代理，其余请求一律保持直连。
 *
 * 为什么需要：`opencode-mobile-notifications` 把通知 POST 到
 * `https://opencode-notify-relay.anomalyco.workers.dev`，这个域名在本机被墙。
 * 早先的修法是给整个 OpenCode 服务进程设 `HTTP_PROXY/HTTPS_PROXY`，那等于把
 * hub 网关和所有 provider 一起绑在代理客户端上，代理一关全断。
 *
 * 这里改成按请求定向：拦截全局 `fetch`，只对白名单 origin 注入代理，其它请求
 * 原样放行，不碰全局 dispatcher，也不改任何环境变量。
 *
 * ## 两种运行时
 *
 * - **Bun**：`fetch(url, { proxy })` 是官方支持的每请求代理。
 * - **Node**：`RequestInit.proxy` 不存在，改用 undici 自己的 `fetch` +
 *   `ProxyAgent`。⚠️ 不能用内置 fetch 收外部 dispatcher：两者的 handler 契约
 *   不同源，会在建连前抛 `UND_ERR_INVALID_ARG`（被包成无信息的 fetch failed）。
 *
 * ## 幂等
 *
 * 插件重载会让 setup 再跑一次，而全局 `fetch` 是进程级单例。包装时把原函数记在
 * 模块外，重载先还原再包，避免多层嵌套；卸载时同样还原。
 */

const RELAY_ORIGINS = ["https://opencode-notify-relay.anomalyco.workers.dev"]

type FetchLike = typeof fetch
type WrappedFetch = FetchLike & { __notifyProxy?: { proxy: string; origins: Set<string> } }

const slot = globalThis as unknown as { __notifyProxyOriginal?: FetchLike }

const isBun = () => typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"

function originOf(input: RequestInfo | URL): string | undefined {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    return new URL(raw).origin
  } catch {
    return undefined
  }
}

type Undici = typeof import("undici")
type Transport = { fetch: FetchLike; dispatcher: unknown }

const transports = new Map<string, Promise<Transport | undefined>>()

/**
 * 取一份 undici 自己的 fetch + ProxyAgent（每个代理地址一份，进程内复用）。
 * 失败返回 undefined，调用方退回直连——通知发不出去，但不影响其它请求。
 */
function undiciTransport(proxy: string, undici: Undici): Transport {
  const cache = globalThis as unknown as { __notifyProxyAgents?: Map<string, unknown> }
  const agents = (cache.__notifyProxyAgents ??= new Map())
  let agent = agents.get(proxy)
  if (agent === undefined) {
    // pipelining: 0 + clientFactory 是上游实测过的必要项：默认 keep-alive 池会被
    // 代理静默关闭空闲 CONNECT 隧道，请求会一直挂着不返回。
    agent = new undici.ProxyAgent({
      uri: proxy,
      clientFactory: (origin: URL, options: object) => new undici.Agent({ ...(options as object), pipelining: 0 }),
    })
    agents.set(proxy, agent)
  }
  return { fetch: undici.fetch as unknown as FetchLike, dispatcher: agent }
}

function transportFor(proxy: string): Promise<Transport | undefined> {
  let hit = transports.get(proxy)
  if (hit === undefined) {
    hit = (async () => {
      try {
        const undici = (await import("undici")) as Undici
        return undiciTransport(proxy, undici)
      } catch {
        return undefined
      }
    })()
    transports.set(proxy, hit)
  }
  return hit
}

function install(proxy: string, origins: string[], log: (message: string) => void): FetchLike {
  const base = slot.__notifyProxyOriginal ?? globalThis.fetch
  slot.__notifyProxyOriginal = base

  const originSet = new Set(
    origins.map((value) => {
      try {
        return new URL(value).origin
      } catch {
        return value
      }
    }),
  )

  const bun = isBun()
  let warned = false

  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const origin = originOf(input)
    if (origin === undefined || !originSet.has(origin)) return base(input, init)

    // 调用方自己指定了出口就不覆盖。
    const given = init as (RequestInit & { proxy?: string; dispatcher?: unknown }) | undefined
    if (given?.proxy !== undefined || given?.dispatcher !== undefined) return base(input, given)

    if (bun) return base(input, { ...(given ?? {}), proxy } as RequestInit)

    const transport = await transportFor(proxy)
    if (transport === undefined) {
      if (!warned) {
        warned = true
        log(`relay proxy skipped: undici is not usable, ${origin} stays direct`)
      }
      return base(input, given)
    }
    // 用 undici 自己的 fetch 发这条请求，dispatcher 才是同源的。
    return transport.fetch(input as never, { ...(given ?? {}), dispatcher: transport.dispatcher } as never)
  }) as WrappedFetch

  wrapped.__notifyProxy = { proxy, origins: originSet }
  globalThis.fetch = wrapped
  log(`relay proxy active (${bun ? "bun" : "node"}): ${[...originSet].join(", ")} -> ${proxy}`)
  return base
}

export default Plugin.define({
  id: "notify-proxy",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Record<string, unknown>
    const proxy =
      (typeof options.proxy === "string" && options.proxy.trim()) ||
      process.env.NOTIFY_PROXY?.trim() ||
      "http://127.0.0.1:3067"
    const origins =
      Array.isArray(options.origins) && options.origins.length > 0
        ? options.origins.filter((value): value is string => typeof value === "string")
        : RELAY_ORIGINS

    const log = (message: string) => console.log(`[notify-proxy] ${message}`)

    // 代理地址为空或显式 direct：什么都不装，保持完全直连。
    if (!proxy || proxy.toLowerCase() === "direct") {
      log("disabled (direct)")
      return
    }

    // 重载时先拆掉旧包装，保证全局 fetch 始终只有一层。
    if (slot.__notifyProxyOriginal !== undefined && globalThis.fetch !== slot.__notifyProxyOriginal) {
      globalThis.fetch = slot.__notifyProxyOriginal
    }

    install(proxy, origins, log)

    return () => {
      if (slot.__notifyProxyOriginal !== undefined) globalThis.fetch = slot.__notifyProxyOriginal
      log("relay proxy removed")
    }
  },
})
