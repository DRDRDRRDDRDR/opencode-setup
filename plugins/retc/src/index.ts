import fs from "node:fs"
import https from "node:https"
import os from "node:os"
import path from "node:path"
import { Plugin } from "@opencode/plugin"
import { Retc } from "./rpc.ts"

const FREE = "free/bing"
const FREE_LABEL = "免费机翻 · Bing（零 token，质量一般）"
const LEGACY_DEFAULT = "opencode/deepseek-v4.1-flash-free"
// 默认走聚合路由的 LLM 翻译：机翻（Bing）在长句、代码术语和中文语序上明显更差。
// 需要零 token 时仍可在面板里手动切回 free/bing。
const DEFAULT_MODEL = "hub-aggregate/aggregate-deepseek-v4-1-flash"
const ZHIPU_FALLBACKS = ["glm-5.3-flashx", "glm-5.3-flash"]
const RETIRED_MODELS = ["zhipuai/glm-4.6v", "zhipuai/glm-4.5-air"]
// 设置结构版本：升到 2 时会把旧的 Bing/免费模型默认值迁移到 LLM 翻译。
const SETTINGS_VERSION = 2
const AUTH = path.join(os.homedir(), ".local", "share", "opencode", "auth.json")
const ZHIPU = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
const BING = "https://cn.bing.com"
const BING_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
const RETRY_MS = 800
const SYSTEM = [
  "You translate an AI coding assistant's private reasoning into Simplified Chinese.",
  "Output only the Chinese translation, with no preamble or notes.",
  "Keep code, file paths, commands, identifiers, URLs, numbers and Markdown syntax unchanged.",
  "If the input is already Chinese, return it unchanged.",
].join("\n")

type State = {
  sessionID: string
  partID: string
  text: string
  done: number
  zh: string
  preview: string
  busy: boolean
  complete: boolean
  last: number
  timer?: ReturnType<typeof setTimeout>
}

type Latest = {
  text: string
  status: string
  model: string
}

type HistoryEntry = {
  id: string
  at: number
  text: string
  model: string
}

function boundary(text: string) {
  let index = text.lastIndexOf("\n\n")
  if (index < 120) index = text.lastIndexOf("\n")
  if (index < 120) {
    const match = text.match(/[\s\S]*[。！？]/) || text.match(/[\s\S]*[.!?][\s"')\]]/)
    index = match ? match[0].length : -1
  }
  return index >= 120 ? Math.min(index + 1, 1600) : 0
}

function zhipuKey() {
  const env = process.env.ZHIPUAI_API_KEY
  if (env && env.trim()) return env.trim()
  try {
    const json = JSON.parse(fs.readFileSync(AUTH, "utf8"))
    const key = json?.zhipuai?.key
    return typeof key === "string" ? key.trim() : ""
  } catch {
    return ""
  }
}

function clean(text: string) {
  let out = text
  out = out.replace(/^(?:好的|当然|没问题|以下是|这是|我来)[^\n]{0,60}?[：:]\s*/u, "")
  out = out.replace(/^(?:好的|当然|没问题)[^\n]{0,60}?\n+/u, "")
  out = out.replace(/^-{3,}\s*\n?/, "")
  return out.trimStart()
}

class ZhipuError extends Error {
  code: string

  constructor(message: string, code = "") {
    super(message)
    this.name = "ZhipuError"
    this.code = code
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const DEBUG = process.env.RETC_DEBUG ? path.join(os.tmpdir(), "retc-debug.log") : ""
function debug(line: string) {
  if (!DEBUG) return
  try {
    fs.appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`)
  } catch {}
}

async function zhipuFailure(res: Response) {
  let code = ""
  let message = ""
  try {
    const body = await res.text()
    try {
      const json = JSON.parse(body)
      const detail = json?.error ?? json
      const raw = detail?.code
      code = raw === undefined || raw === null ? "" : String(raw)
      if (typeof detail?.message === "string") message = detail.message
    } catch {
      message = body.slice(0, 200)
    }
  } catch {}
  return { code, message }
}

export async function zhipuTranslate(model: string, text: string, onDelta: (text: string) => void) {
  const key = zhipuKey()
  if (!key) throw new ZhipuError("缺少 zhipuai API key")
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(ZHIPU, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 1,
        top_p: 0.95,
        reasoning_effort: "low",
        stream: true,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: text },
        ],
      }),
      signal: AbortSignal.timeout(45000),
    })
    if (!res.ok) {
      const info = await zhipuFailure(res)
      const detail = info.message ? `：${info.message}` : ""
      if (info.code === "1113") {
        throw new ZhipuError(`zhipuai 资源包不足（${model}，code 1113）${detail}`, info.code)
      }
      if ((res.status === 429 || info.code === "1305") && attempt === 0) {
        await sleep(RETRY_MS)
        continue
      }
      throw new ZhipuError(`zhipuai HTTP ${res.status}${info.code ? ` code ${info.code}` : ""}${detail}`, info.code)
    }
    if (!res.body) throw new ZhipuError("zhipuai 无响应体")
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let out = ""
    let last = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index = buffer.indexOf("\n")
      while (index >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (line.startsWith("data:")) {
          const payload = line.slice(5).trim()
          if (payload && payload !== "[DONE]") {
            try {
              const json = JSON.parse(payload)
              const delta = json?.choices?.[0]?.delta?.content
              if (typeof delta === "string" && delta) {
                out += delta
                const now = Date.now()
                if (now - last >= 120) {
                  last = now
                  onDelta(clean(out))
                }
              }
            } catch {}
          }
        }
        index = buffer.indexOf("\n")
      }
    }
    const zh = clean(out)
    if (!zh) throw new ZhipuError(`zhipuai ${model} 只返回了思考内容，没有译文`, "empty")
    return zh
  }
}

export function zhipuChain(model: string) {
  return [model, ...ZHIPU_FALLBACKS.filter((id) => id !== model)]
}

/* -------------------------------------------------------------------------------------------------
 * 零 token 机翻：Bing 网页翻译
 * 不需要 API key，也不消耗任何模型额度。网页端接口需要先取一次性 token，
 * 失效后自动刷新；相同文本做内存缓存，避免流式输出时重复请求。
 * ----------------------------------------------------------------------------------------------- */

type BingTicket = { ig: string; key: string; token: string; at: number; cookie: string; host: string }

let bingTicket: BingTicket | undefined
let bingPending: Promise<BingTicket> | undefined

type DirectResult = { status: number; body: string; cookies: string[]; host: string }

/**
 * 直连请求（不走系统代理），并手动跟随重定向。
 *
 * OpenCode 服务进程带着 `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY` 运行，Node 的全局 fetch
 * 因此会走 EnvHttpProxyAgent。Bing 的 ttranslatev3 经该代理会返回 **200 但响应体为空**，
 * JSON.parse 抛错后整条机翻链路直接失败（表现为译文面板一直报错、历史不落库）。
 * 这里改用 node:https 建立裸连接绕开代理：既恢复翻译，也避免把思考原文送去代理。
 *
 * 直连时 cn.bing.com 会 301 到 www.bing.com，而 fetch 会自动跟随，裸 https 不会，
 * 所以这里要自己跟一次。
 */
async function direct(host: string, pathname: string, init: {
  method?: string
  headers?: Record<string, string>
  body?: string
  timeout?: number
} = {}, depth = 0): Promise<DirectResult> {
  const res = await new Promise<DirectResult & { location?: string }>((resolve, reject) => {
    const req = https.request(
      {
        host,
        path: pathname,
        method: init.method ?? "GET",
        headers: init.headers ?? {},
        // 不设置 agent，使用 Node 默认直连；NODE_USE_ENV_PROXY 只影响 fetch/undici。
        timeout: init.timeout ?? 20_000,
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on("data", (chunk) => chunks.push(chunk as Buffer))
        response.on("end", () => {
          const raw = response.headers["set-cookie"]
          resolve({
            status: response.statusCode ?? 0,
            location: response.headers.location,
            body: Buffer.concat(chunks).toString("utf8"),
            cookies: Array.isArray(raw) ? raw : [],
            host,
          })
        })
      },
    )
    req.on("timeout", () => req.destroy(new Error("Bing 请求超时")))
    req.on("error", reject)
    if (init.body !== undefined) req.write(init.body)
    req.end()
  })

  if ([301, 302, 307, 308].includes(res.status) && res.location && depth < 4) {
    const next = new URL(res.location)
    return direct(next.hostname, next.pathname + next.search, init, depth + 1)
  }
  return { status: res.status, body: res.body, cookies: res.cookies, host: res.host }
}

function cookieHeader(cookies: string[]) {
  return cookies.map((item) => item.split(";")[0]).join("; ")
}

async function bingAuth(force = false): Promise<BingTicket> {
  if (!force && bingTicket && Date.now() - bingTicket.at < 8 * 60_000) return bingTicket
  if (!bingPending) {
    bingPending = (async () => {
      const res = await direct("cn.bing.com", "/translator", {
        headers: {
          "user-agent": BING_UA,
          "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
      })
      if (res.status !== 200) throw new Error(`Bing 页面 HTTP ${res.status}`)
      const ig = res.body.match(/IG:"([^"]+)"/)?.[1]
      const params = res.body.match(/params_AbusePreventionHelper\s*=\s*\[([^\]]+)\]/)?.[1] ?? ""
      const match = params.match(/^(\d+),"([^"]+)",(\d+)$/)
      if (!ig || !match) throw new Error("Bing 页面缺少翻译 token")
      bingTicket = { ig, key: match[1], token: match[2], at: Date.now(), cookie: cookieHeader(res.cookies), host: res.host }
      return bingTicket
    })().finally(() => {
      bingPending = undefined
    })
  }
  return bingPending
}

function bingSplit(text: string, max = 1400) {
  const source = text.replace(/\r\n?/g, "\n")
  if (source.length <= max) return [source]
  const parts: string[] = []
  let rest = source
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max)
    if (cut < max * 0.45) cut = rest.lastIndexOf("\n", max)
    if (cut < max * 0.45) cut = rest.lastIndexOf("。", max)
    if (cut < max * 0.45) cut = rest.lastIndexOf(". ", max)
    if (cut < max * 0.45) cut = max
    parts.push(rest.slice(0, cut + 1))
    rest = rest.slice(cut + 1)
  }
  if (rest) parts.push(rest)
  return parts
}

async function bingOnce(text: string, attempt = 0): Promise<string> {
  const ticket = await bingAuth(attempt > 0)
  const body = new URLSearchParams({
    fromLang: "auto-detect",
    to: "zh-Hans",
    text,
    token: ticket.token,
    key: ticket.key,
  }).toString()
  const res = await direct(ticket.host, `/ttranslatev3?isVertical=1&&IG=${ticket.ig}&IID=translator.5028.1`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      "user-agent": BING_UA,
      referer: `https://${ticket.host}/translator`,
      origin: `https://${ticket.host}`,
      ...(ticket.cookie ? { cookie: ticket.cookie } : {}),
    },
    body,
  })
  const raw = res.body
  let json: any
  try {
    // 代理会把响应压成空字符串，这里明确区分「空响应」与「格式错误」，方便排错。
    if (!raw.trim()) throw new Error("empty body")
    json = JSON.parse(raw)
  } catch {
    // token 过期时 Bing 会返回 400/205 或空体，刷新一次再试。
    if (attempt === 0) {
      bingTicket = undefined
      return bingOnce(text, 1)
    }
    throw new Error(`Bing 翻译失败：${raw.slice(0, 160) || `HTTP ${res.status} 空响应`}`)
  }
  const detail = Array.isArray(json) ? json[0] : json
  const zh = detail?.translations?.[0]?.text
  if (typeof zh === "string" && zh.trim()) return zh

  // token 过期时 Bing 会返回 400/205，刷新一次再试。
  if (attempt === 0) {
    bingTicket = undefined
    return bingOnce(text, 1)
  }
  throw new Error(`Bing 翻译失败：${raw.slice(0, 160)}`)
}

const bingCache = new Map<string, string>()

export async function bingTranslate(text: string): Promise<string> {
  const source = text.trim()
  if (!source) return ""
  const cached = bingCache.get(source)
  if (cached) return cached
  const chunks = bingSplit(source)
  const out: string[] = []
  for (const chunk of chunks) {
    const zh = await bingOnce(chunk)
    out.push(zh)
  }
  const result = out.join("\n").trim()
  if (bingCache.size > 300) {
    const first = bingCache.keys().next().value
    if (first !== undefined) bingCache.delete(first)
  }
  bingCache.set(source, result)
  return result
}

export default Plugin.define({
  id: "retc",
  async setup(ctx) {
    let settings = { model: DEFAULT_MODEL }
    try {
      const saved: any = await ctx.storage.get("settings")
      if (saved && typeof saved.model === "string" && saved.model.includes("/") && !RETIRED_MODELS.includes(saved.model)) {
        settings = { model: saved.model }
      }
      // 一次性迁移：旧默认（opencode 免费模型 / Bing 机翻）改成聚合 LLM 翻译。
      // 带版本号，避免用户之后手动选回 Bing 又被重启覆盖。
      const version = typeof saved?.v === "number" ? saved.v : 1
      if (version < SETTINGS_VERSION) {
        if (settings.model === LEGACY_DEFAULT || settings.model === FREE) {
          settings = { model: DEFAULT_MODEL }
        }
        await ctx.storage.set("settings", { ...settings, v: SETTINGS_VERSION })
      }
    } catch {}

    const states = new Map<string, State>()
    const latest = new Map<string, Latest>()
    const histories = new Map<string, HistoryEntry[]>()

    const loadHistory = async (sessionID: string) => {
      if (histories.has(sessionID)) return histories.get(sessionID) ?? []
      try {
        const saved: any = await ctx.storage.get("history." + sessionID)
        if (Array.isArray(saved)) {
          histories.set(sessionID, saved)
          return saved
        }
      } catch {}
      histories.set(sessionID, [])
      return []
    }

    const saveEntry = (sessionID: string, entry: HistoryEntry) => {
      if (!entry.text.trim()) return
      const list = histories.get(sessionID) ?? []
      const next = [entry, ...list.filter((item) => item.id !== entry.id)].slice(0, 50)
      histories.set(sessionID, next)
      void ctx.storage.set("history." + sessionID, next).catch(() => {})
    }

    const ref = () => {
      const [providerID, ...rest] = settings.model.split("/")
      return { providerID, id: rest.join("/") }
    }

    const reg = await ctx.rpc.register(Retc as any, {
      snapshot: async (input: any) => {
        const hit = latest.get(input.sessionID)
        if (hit) return hit
        const entries = await loadHistory(input.sessionID)
        const last = entries[0]
        return last ? { text: last.text, status: "done", model: last.model } : { text: "", status: "idle", model: settings.model }
      },
      models: async () => {
        const result: any = await ctx.model.list()
        const list: any[] = Array.isArray(result) ? result : result?.data ?? []
        const models = list.map((model) => ({
          providerID: model.providerID,
          id: model.id,
          name: model.name ?? model.id,
        }))
        return {
          models: [{ providerID: "free", id: "bing", name: FREE_LABEL }, ...models],
        }
      },
      getSettings: async () => ({ model: settings.model }),
      setSettings: async (input: any) => {
        settings = { model: input.model }
        await ctx.storage.set("settings", settings)
        return { ok: true }
      },
      history: async (input: any) => {
        const entries = await loadHistory(input.sessionID)
        return { entries }
      },
    })

    const emit = (state: State, status: string) => {
      const view = state.zh + (state.preview ? (state.zh ? "\n\n" : "") + state.preview : "")
      latest.set(state.sessionID, { text: view, status, model: settings.model })
      if (status === "done" && state.zh.trim()) {
        saveEntry(state.sessionID, {
          id: state.partID,
          at: Date.now(),
          text: state.zh,
          model: settings.model,
        })
      }
      void reg.events
        .emit("reasoning", {
          sessionID: state.sessionID,
          partID: state.partID,
          text: view,
          stable: state.zh,
          preview: state.preview,
          status,
          model: settings.model,
        })
        .catch(() => {})
    }

    const prompt = (text: string) => [SYSTEM, "", "Text:", text].join("\n")

    const ask = async (text: string, onDelta: (text: string) => void) => {
      const target = ref()
      if (target.providerID === "free") {
        debug(`ask free/bing start ${text.length} chars`)
        const zh = await bingTranslate(text)
        debug(`ask free/bing done ${zh.slice(0, 60)}`)
        onDelta(zh)
        return zh
      }
      if (target.providerID === "zhipuai") {
        const chain = zhipuChain(target.id)
        let last: unknown = new ZhipuError(`zhipuai 没有可用的翻译模型（${target.id}）`)
        for (const id of chain) {
          try {
            return await zhipuTranslate(id, text, onDelta)
          } catch (error) {
            last = error
            onDelta("")
          }
        }
        throw last
      }
      const result = await ctx.experimental.generate.text({ model: target, prompt: prompt(text) })
      const out = clean(result.text)
      if (out.trim()) {
        onDelta(out)
        return out
      }
      throw new Error(`翻译模型 ${target.providerID}/${target.id} 返回空结果`)
    }

    const schedule = (state: State) => {
      if (state.timer) return
      state.timer = setTimeout(() => {
        state.timer = undefined
        void pump(state)
      }, 600)
    }

    const pump = async (state: State) => {
      if (state.busy) return
      const rest = state.text.slice(state.done)
      if (!rest.trim()) {
        if (state.complete) emit(state, "done")
        else schedule(state)
        return
      }
      const final = state.complete || Date.now() - state.last > 2400
      const size = final ? Math.min(rest.length, 3000) : boundary(rest)
      if (size <= 0) {
        schedule(state)
        return
      }
      const chunk = rest.slice(0, size)
      if (!/[A-Za-z\u4e00-\u9fff]{2}/.test(chunk)) {
        state.done += size
        void pump(state)
        return
      }
      state.busy = true
      state.preview = ""
      emit(state, "live")
      try {
        const zh = await ask(chunk, (partial) => {
          state.preview = partial
          emit(state, "live")
        })
        state.done += size
        if (zh.trim()) state.zh = state.zh ? state.zh + "\n\n" + zh : zh
        state.preview = ""
        state.busy = false
        emit(state, state.complete && state.done >= state.text.length ? "done" : "live")
        if (state.done < state.text.length || !state.complete) void pump(state)
      } catch (error) {
        debug(`pump error ${String(error)}`)
        state.preview = ""
        state.busy = false
        emit(state, "error")
      }
    }

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.reasoning.started", "session.reasoning.delta", "session.reasoning.ended"],
          signal: controller.signal,
        })) {
          const data: any = (event as any).data
          if (!data || typeof data.sessionID !== "string") continue
          debug(`event ${event.type} ${data.sessionID} ${data.assistantMessageID}:${data.ordinal}`)
          const sid: string = data.sessionID
          // 与桌面端 DOM 的 data-timeline-part-id 保持一致：
          // `${assistantMessageID}:reasoning:${ordinal}`
          const partID = `${data.assistantMessageID ?? ""}:reasoning:${data.ordinal ?? 0}`
          let state = states.get(sid)
          if (!state || state.partID !== partID) {
            if (state && state.zh.trim()) {
              saveEntry(sid, { id: state.partID, at: Date.now(), text: state.zh, model: settings.model })
            }
            state = {
              sessionID: sid,
              partID,
              text: "",
              done: 0,
              zh: "",
              preview: "",
              busy: false,
              complete: false,
              last: Date.now(),
            }
            states.set(sid, state)
            emit(state, "idle")
          }
          if (event.type === "session.reasoning.started") {
            state.text = ""
          } else if (event.type === "session.reasoning.delta") {
            state.text += typeof data.delta === "string" ? data.delta : ""
          } else {
            state.text = typeof data.text === "string" ? data.text : state.text
            state.complete = true
          }
          state.last = Date.now()
          if (!state.text.trim()) continue
          if (!/[A-Za-z]{3}/.test(state.text)) {
            if (state.complete) emit(state, "done")
            continue
          }
          void pump(state)
        }
      } catch {}
    })()

    return () => {
      for (const state of states.values()) {
        if (state.zh.trim()) {
          saveEntry(state.sessionID, { id: state.partID, at: Date.now(), text: state.zh, model: settings.model })
        }
      }
      controller.abort()
      void reg.dispose()
    }
  },
})
