import { Model, Plugin, Provider } from "@opencode/plugin"
import { Context } from "@deepseek-ai/cordis"
import Credentials from "@deepseek-ai/dsh-credentials"
import LocalCredentials from "@deepseek-ai/dsh-credentials-local"
import Llm from "@deepseek-ai/dsh-llm"
import Commands from "@deepseek-ai/dsh-commands"
import Attachments from "@deepseek-ai/dsh-attachment-local"
import * as Hub from "dsh-providers-hub"
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { ProvidersHubRpc } from "./rpc.ts"

/**
 * opencode-providers-hub
 *
 * Hosts the DSH providers hub (`dsh-codearts-auth`) inside an OpenCode V2
 * plugin:
 *
 *   1. On first run it copies the DSH credential store and Jet Hub state into an
 *      OpenCode-owned directory, so the accounts survive removing DSH.
 *   2. It boots the hub on a private cordis context with the real DSH credential
 *      and LLM services, which also starts the hub's OpenAI-compatible gateway.
 *   3. It registers that gateway as an OpenCode provider, so every route the hub
 *      exposes (codearts, trae, qoder, buddy, ...) shows up in the model list.
 *   4. It captures the hub's `/api/jet-hub` management route and forwards it over
 *      OpenCode RPC, so the settings page can manage accounts without DSH.
 */

const HOME_DIR = path.join(homedir(), ".config", "opencode", "providers-hub")
const DSH_DIR = path.join(homedir(), ".dsh")
const GATEWAY_PORT = process.env.PROVIDERS_HUB_PORT ?? "18736"
const GATEWAY_URL = `http://127.0.0.1:${GATEWAY_PORT}/v1`
const PACKAGE = "@opencode/ai/providers/openai-compatible"
const EFFORT_LADDER = ["low", "medium", "high"] as const
const HUB_ROUTE = "/api/jet-hub"
const HUB_ENDPOINT = "jet-hub"
const CACHE_KEY = "models.v1"
const VISION_KEY = "vision.v1"
const VISION_DEFAULT = { enabled: true, model: "buddy/glm-5.3-flash", baseURL: GATEWAY_URL }

type VisionSettings = typeof VISION_DEFAULT

function lumaEntry(): string {
  const require = createRequire(import.meta.url)
  try {
    return require.resolve("luma-mcp")
  } catch {
    return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "luma-mcp", "build", "index.js")
  }
}

type WireModel = {
  id: string
  name?: string
  owned_by?: string
  context_window?: number
  input?: string[]
}

const PROVIDER_NAMES: Record<string, string> = {
  codearts: "CodeArts",
  buddy: "CodeBuddy",
  workbuddy: "WorkBuddy",
  lobsterai: "LobsterAI",
  qoder: "Qoder",
  qodercn: "Qoder 中国版",
  trae: "TRAE",
  loomy: "Loomy",
  raccoon: "Raccoon",
  minimax: "MiniMax",
  minimaxintl: "MiniMax 国际版",
  zcode: "ZCode",
  officeace: "OfficeAce",
  cline: "Cline",
  gemini: "Gemini",
  accio: "Accio",
  aggregate: "聚合路由",
  "jet-hub-auto": "自动选号",
  opencode: "OpenCode",
  magicrew: "超级麦吉",
  magicrewintl: "MagiCrew 国际版",
  astudio: "AstronStudio",
  codely: "Codely",
  autoclaw: "AutoClaw",
  autoclawintl: "AutoClaw 国际版",
  modelscope: "ModelScope",
  qiniu: "七牛云",
  monkeycode: "MonkeyCode",
  monkeycodeintl: "MonkeyCode 国际版",
  baizhi: "百智",
  marvis: "Marvis",
  today: "Today",
}

type HubRoute = {
  path: string
  methods?: string[]
  fetch(request: Request): Promise<Response>
}

type HubHost = {
  host: Context
  routes: Map<string, HubRoute>
  version: string
  gatewayKey?: string
}

/**
 * The hub host owns the gateway listener and account refreshers, so it cannot
 * be reloaded in place: killing the listener from inside the old host is not
 * possible after the new code takes over. Record which package version built
 * it so an upgrade is detected instead of silently serving the old methods.
 */
function hubVersion(): string {
  try {
    const require = createRequire(import.meta.url)
    const pkg = require("dsh-providers-hub/package.json") as { version?: string }
    return pkg.version ?? "unknown"
  } catch {
    return "unknown"
  }
}

// Plugin reloads re-import this module, but the server process keeps globals.
// Sharing the host avoids a second listener on the gateway port and keeps the
// captured management route usable after a reload.
const slot = globalThis as unknown as {
  __providersHub?: HubHost
  /**
   * In-flight boot. `setup()` runs once per workspace and again on every
   * plugin reload, and the boot is async, so without a shared promise each
   * concurrent caller passes the `__providersHub` check before the first one
   * has registered its host. That produced two or three hubs on the same
   * state directory, each with its own account refresher writing the whole
   * file back from its own stale snapshot. Keep the promise on globalThis so
   * reloaded module instances join the boot instead of starting another one.
   */
  __providersHubMounting?: Promise<void>
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function migrateHome(log: (message: string) => void) {
  mkdirSync(HOME_DIR, { recursive: true })

  const credentials = path.join(HOME_DIR, ".credentials.yaml")
  const sourceCredentials = path.join(DSH_DIR, ".credentials.yaml")
  if (!existsSync(credentials) && existsSync(sourceCredentials)) {
    copyFileSync(sourceCredentials, credentials)
    log("migrated .credentials.yaml")
  }

  const hubState = path.join(HOME_DIR, "jet-hub")
  const sourceHub = path.join(DSH_DIR, "jet-hub")
  if (!existsSync(hubState) && existsSync(sourceHub)) {
    cpSync(sourceHub, hubState, { recursive: true })
    log("migrated jet-hub state")
  }

  // DSH may have enabled "allow LAN" on its gateway. OpenCode only needs the
  // loopback endpoint, so pin our copy to 127.0.0.1 instead of 0.0.0.0.
  const statePath = path.join(hubState, "state.json")
  if (existsSync(statePath)) {
    try {
      const state = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>
      if (state.gatewayAllowLan !== false) {
        state.gatewayAllowLan = false
        writeFileSync(statePath, JSON.stringify(state, null, 2))
        log("pinned gateway to loopback")
      }
    } catch (error) {
      log(`could not update gateway state: ${String(error)}`)
    }
  }
}

function readKey(): string | undefined {
  try {
    return readFileSync(path.join(HOME_DIR, "openai-gateway", "api-key"), "utf8").trim()
  } catch {
    return undefined
  }
}

async function fetchModels(key: string): Promise<WireModel[]> {
  const response = await fetch(`${GATEWAY_URL}/models`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`gateway /models returned ${response.status}`)
  const body = (await response.json()) as { data?: WireModel[] }
  return Array.isArray(body.data) ? body.data : []
}

async function callHub(method: string, payload: unknown): Promise<unknown> {
  const route = slot.__providersHub?.routes.get(HUB_ROUTE)
  if (!route) throw new Error("Jet Hub management route is not ready yet.")

  const response = await route.fetch(
    new Request("http://127.0.0.1/api/jet-hub", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: `opencode-${Date.now()}`,
        method: HUB_ENDPOINT,
        payload: { method, payload: payload ?? {} },
      }),
    }),
  )
  return response.json()
}

/**
 * Group the hub's models by upstream provider, the way DSH lists them.
 *
 * Each route becomes its own OpenCode provider (`hub-<route>`), so the picker
 * shows a provider group per channel instead of one flat list. The provider ID
 * is prefixed to avoid colliding with built-in providers such as `opencode`.
 */
function buildProviderGroups(wire: WireModel[]): Map<string, WireModel[]> {
  const groups = new Map<string, WireModel[]>()

  for (const item of wire) {
    const slash = item.id.indexOf("/")
    const route = item.owned_by ?? (slash > 0 ? item.id.slice(0, slash) : "hub")
    const list = groups.get(route) ?? []
    list.push(item)
    groups.set(route, list)
  }

  return groups
}

function buildModels(providerID: Provider.ID, route: string, wire: WireModel[]): Model.Info[] {
  // OpenCode keys models by id across all providers, so ids must be globally
  // unique. Channels and the aggregator publish the same short names
  // (`glm-5-3` etc.); without the route prefix the aggregator's copy is
  // overwritten and its group collapses to the single `auto` entry.
  const prefix = `${route}-`
  const used = new Set<string>()
  const models: Model.Info[] = []

  for (const item of wire) {
    const slash = item.id.indexOf("/")
    const localID = slash > 0 ? item.id.slice(slash + 1) : item.id
    let id = `${prefix}${localID}`
    let suffix = 2
    while (used.has(id)) id = `${prefix}${localID}-${suffix++}`
    used.add(id)

    const base = Model.Info.default(providerID, Model.ID.make(id))

    models.push({
      ...base,
      // `modelID` is what the gateway receives; `id` is only the picker key.
      modelID: Model.ID.make(item.id),
      name: item.name ?? localID,
      package: PACKAGE,
      settings: {},
      // The picker groups by family and hides entries without one.
      family: Model.Family.make(id),
      capabilities: {
        ...base.capabilities,
        tools: true,
        input: (item.input ?? ["text"]) as never,
        output: ["text"] as never,
      },
      limit: {
        ...base.limit,
        ...(item.context_window ? { context: item.context_window } : {}),
      },
      // Explicit variants also work with SDKs predating capabilities.reasoning.
      variants: EFFORT_LADDER.map((effort) => ({
        id: Model.VariantID.make(effort),
        body: { reasoning_effort: effort },
      })),
    })
  }

  return models
}

export default Plugin.define({
  id: "providers-hub",
  async setup(ctx) {
    const log = (message: string) => console.log(`[providers-hub] ${message}`)

    // Register the RPC surface before any boot step. The host disables a plugin
    // whose setup or provider transform throws, and a disabled plugin loses its
    // RPC registrations: the settings page then reports "RPC is unavailable:
    // providers-hub" for a fault that happened somewhere else entirely.
    // Registering first keeps account and usage management reachable so the
    // real failure stays visible instead of disappearing behind that error.
    let vision: VisionSettings = { ...VISION_DEFAULT }

    // The host keeps plugin console.log out of its log file, so a registration
    // failure would otherwise be invisible. Write it to a file the user can
    // inspect after the fact.
    const trace = (message: string) => {
      try {
        mkdirSync(HOME_DIR, { recursive: true })
        writeFileSync(path.join(HOME_DIR, "setup-trace.log"), `${new Date().toISOString()} ${message}\n`, {
          flag: "a",
        })
      } catch {
        // last resort: the stderr stream still reaches --print-logs
        try {
          process.stderr.write(`[providers-hub] ${message}\n`)
        } catch {}
      }
    }
    trace("setup entered")

    try {
      await ctx.rpc.register(ProvidersHubRpc, {
      call: async (raw) => {
        const input = raw as { method: string; payload?: unknown }
        return { result: (await callHub(input.method, input.payload)) as Record<string, unknown> }
      },
      visionGet: async () => ({
        settings: { ...vision },
        available: existsSync(lumaEntry()),
      }),
      visionSet: async (raw) => {
        const input = raw as { enabled?: boolean; model?: string }
        if (typeof input.enabled === "boolean") vision.enabled = input.enabled
        if (typeof input.model === "string" && input.model.trim()) vision.model = input.model.trim()
        await ctx.storage.set(VISION_KEY, { enabled: vision.enabled, model: vision.model, baseURL: vision.baseURL })
        await ctx.mcp.reload()
        log(`vision model: ${vision.enabled ? vision.model : "disabled"}`)
        return { settings: { ...vision } }
      },
      visionModels: async () => {
        const key = readKey()
        const models = key ? await fetchModels(key) : []
        return {
          models: models
            .filter((model) => (model.input ?? []).includes("image"))
            .map((model) => ({ id: model.id, name: model.name ?? model.id, provider: model.owned_by ?? "" })),
        }
      },
      // The renderer cannot read a picked path; the host can. Used by the
      // backup importer after the native picker returns a file.
      readFile: async (raw) => {
        const input = raw as { path: string }
        const text = readFileSync(input.path, "utf8")
        if (text.length > 32 * 1024 * 1024) throw new Error("文件超过 32MB，不是有效的 Jet Hub 备份")
        return { text }
      },
    })
    log("rpc registered: providers-hub.call is reachable")
    trace("rpc registered ok")
    } catch (error) {
      trace(`rpc register FAILED: ${String(error)}`)
      log(`could not register the RPC surface: ${String(error)}`)
      throw error
    }

    // Everything below shapes the model list and the gateway. None of it is
    // worth losing the RPC surface over, so a failure here is logged and the
    // setup continues; the host only disables the plugin when setup throws.
    try {
      migrateHome(log)
    } catch (error) {
      log(`could not prepare the hub state directory: ${String(error)}`)
    }
    // Upstream appends `jet-hub` and `openai-gateway` to this base directory.
    process.env.DSH_JET_HUB_STATE_DIR = HOME_DIR
    process.env.DSH_HOME = HOME_DIR
    process.env.DSH_OPENAI_GATEWAY_PORT = GATEWAY_PORT

    // Register from the previous run's inventory immediately, so the model
    // picker is populated from the first render; the live gateway list replaces
    // it as soon as the hub answers.
    const cached = await ctx.storage.get(CACHE_KEY).catch((error: unknown) => {
      log(`could not read the model cache: ${String(error)}`)
      return undefined
    })
    const cachedWire = (Array.isArray(cached) ? cached : []).filter(
      (item): item is WireModel => !!item && typeof item === "object" && typeof item.id === "string",
    )
    const source = {
      key: readKey() ?? "",
      wire: cachedWire,
      // Largest snapshot seen this run; only a bigger inventory may overwrite it.
      cached: cachedWire,
    }

    // The host disables the whole plugin when a provider transform throws, and a
    // disabled plugin loses its RPC registrations. One malformed cache entry used
    // to take the entire settings page down with it, so guard the loop and keep
    // the healthy routes.
    await ctx.provider.transform((editor) => {
      if (source.wire.length === 0) return
      for (const [route, list] of buildProviderGroups(source.wire)) {
        try {
          const providerID = Provider.ID.make(`hub-${route}`)
          editor.add({
            info: {
              ...Provider.Info.empty(providerID),
              name: PROVIDER_NAMES[route] ?? route,
              activation: "enabled",
              package: PACKAGE,
              settings: { baseURL: GATEWAY_URL, apiKey: source.key },
            },
            models: buildModels(providerID, route, list),
          })
        } catch (error) {
          trace(`inventory failed models=${list.length} type=${error instanceof Error ? error.name : typeof error}`)
          log(`could not publish the cached model list: ${String(error)}`)
        }
      }
    })

    const publish = async (key: string, wire: WireModel[]) => {
      source.key = key
      // The gateway fills its catalog lazily: on a cold start the aggregator
      // advertises one model and only later expands to the full list. A smaller
      // snapshot is a warm-up step, not a truth: keep the larger inventory for
      // both the registered models and the cache.
      if (wire.length >= source.cached.length) {
        source.cached = wire
        source.wire = wire
        await ctx.storage.set(CACHE_KEY, wire).catch((error: unknown) => {
          log(`could not persist the model cache: ${String(error)}`)
        })
      } else {
        source.wire = source.cached
      }
      await ctx.provider.reload().catch((error: unknown) => {
        trace(`provider reload failed type=${error instanceof Error ? error.name : typeof error}`)
        log(`could not reload providers: ${String(error)}`)
      })
      log(`registered ${source.wire.length} models across ${buildProviderGroups(source.wire).size} providers`)
    }

    const startHost = (): HubHost => {
      const host = new Context()
      const routes = new Map<string, HubRoute>()

      host.reflect.provide("connection", {
        fetch: {
          register(route: HubRoute) {
            routes.set(route.path, route)
          },
        },
      })

      host.plugin(LocalCredentials as never, { path: path.join(HOME_DIR, ".credentials.yaml") } as never)
      host.plugin(Credentials as never, {} as never)
      host.plugin(Attachments as never, {} as never)
      host.plugin(Llm as never, {} as never)
      host.plugin(Commands as never, {} as never)

      const state: HubHost = { host, routes, version: hubVersion() }
      slot.__providersHub = state
      return state
    }

    const mountOnce = async () => {
      const existing = slot.__providersHub
      if (existing && existing.version === hubVersion()) {
        // Another workspace (or a reloaded copy of this module) already owns
        // the host. Wait for its gateway instead of racing it with a second
        // listener: a second host spawns another account refresher, and that
        // refresher writes the whole state file back from its own stale
        // snapshot, silently undoing provider toggles written elsewhere.
        for (let attempt = 0; attempt < 40; attempt++) {
          const key = readKey()
          if (key) {
            try {
              const models = await fetchModels(key)
              if (models.length > 0) {
                await publish(key, models)
                log("reused the running hub")
                return
              }
            } catch {
              // gateway is still starting up
            }
          }
          await sleep(500)
        }
        log("reused the running hub; its gateway never answered")
        return
      }

      startHost()
      await sleep(1000)
      slot.__providersHub!.host.plugin(Hub as never, {} as never)

      // The gateway advertises its catalog progressively: the aggregator starts
      // with a single entry and expands once each channel's catalog loads. Poll
      // until the inventory stops growing, then publish that settled snapshot.
      let stable = 0
      let lastCount = -1

      for (let attempt = 0; attempt < 120; attempt++) {
        await sleep(500)
        const key = readKey()
        if (!key) continue
        try {
          const models = await fetchModels(key)
          if (models.length === 0) continue
          slot.__providersHub!.gatewayKey = key
          await publish(key, models)

          if (models.length === lastCount) stable++
          else {
            stable = 0
            lastCount = models.length
          }
          if (stable >= 4) return
        } catch {
          // gateway is not listening yet
        }
      }
      log("gateway did not settle; keeping the largest snapshot seen")
    }

    const storedVision = (await ctx.storage.get(VISION_KEY).catch(() => undefined)) as
      | Partial<VisionSettings>
      | undefined
    if (storedVision) vision = { ...VISION_DEFAULT, ...storedVision }

    await ctx.mcp.transform((editor) => {
      if (!vision.enabled) {
        editor.remove("vision")
        return
      }
      // A missing luma-mcp entrypoint must not take the plugin down with it:
      // the vision server is a side feature, the account pages are the point.
      try {
        editor.set("vision", {
          type: "local",
          command: [process.env.PROVIDERS_HUB_NODE ?? "node", lumaEntry()],
          environment: {
            MODEL_PROVIDER: "custom",
            CUSTOM_BASE_URL: vision.baseURL,
            CUSTOM_API_KEY: readKey() ?? "",
            CUSTOM_MODEL_NAME: vision.model,
            MAX_TOKENS: "2048",
          },
        })
      } catch (error) {
        log(`could not register the vision MCP server: ${String(error)}`)
      }
    })

    const mountHub = (): Promise<void> => {
      const pending = slot.__providersHubMounting
      if (pending) return pending
      const run = mountOnce().finally(() => {
        if (slot.__providersHubMounting === run) slot.__providersHubMounting = undefined
      })
      slot.__providersHubMounting = run
      return run
    }

    void mountHub().catch((error: unknown) => {
      trace(`boot failed type=${error instanceof Error ? error.name : typeof error}`)
      log(`boot failed: ${String(error)}`)
    })

    return async () => {
      // The hub host owns the gateway and account refreshers. Leaving it alive
      // across plugin reloads lets the next instance reuse it instead of
      // racing the old listener for port 18736; a real restart reclaims it.
    }
  },
})
