import { Plugin } from "@opencode/plugin"
import type { Mcp } from "@opencode/plugin"
import { loadCatalog } from "./catalog/source.ts"
import {
  buildServerConfigs,
  compact,
  fieldsFor,
  missingFields,
  normalizeStatus,
  toSummary,
} from "./catalog/normalize.ts"
import { McpConnectorRpc } from "./rpc.ts"
import type {
  AuthMode,
  CatalogListInput,
  CatalogGetInput,
  InstallInput,
  InstallResult,
  InstalledPayload,
  InstalledServer,
  RemoveInput,
  RemoveResult,
  ToggleInput,
  ToggleResult,
  Transport,
} from "./types.ts"

const INSTALLS_KEY = "installs.v1"

interface ManagedRecord {
  readonly serverName: string
  readonly connectorId: string
  readonly connectorName: string
  readonly vendor?: string
  readonly icon?: string
  readonly category?: string
  readonly serverKey: string
  readonly authMode: AuthMode
  readonly transport: Transport
  readonly url?: string
  readonly command?: readonly string[]
  readonly config: Mcp.ServerConfig
  readonly installedAt: number
  readonly updatedAt: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isServerConfig = (value: unknown): value is Mcp.ServerConfig => {
  if (!isRecord(value)) return false
  if (value.type === "local") return Array.isArray(value.command) && value.command.every((part) => typeof part === "string")
  if (value.type === "remote") return typeof value.url === "string"
  return false
}

function readRecords(raw: unknown): ManagedRecord[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isRecord).flatMap((record) => {
    if (typeof record.serverName !== "string" || typeof record.connectorId !== "string") return []
    if (typeof record.connectorName !== "string" || typeof record.serverKey !== "string") return []
    if (!isServerConfig(record.config)) return []
    return [
      {
        serverName: record.serverName,
        connectorId: record.connectorId,
        connectorName: record.connectorName,
        vendor: typeof record.vendor === "string" ? record.vendor : undefined,
        icon: typeof record.icon === "string" ? record.icon : undefined,
        category: typeof record.category === "string" ? record.category : undefined,
        serverKey: record.serverKey,
        authMode: (typeof record.authMode === "string" ? record.authMode : "none") as AuthMode,
        transport: typeof record.transport === "string" ? record.transport : record.config.type === "local" ? "stdio" : "streamable-http",
        url: typeof record.url === "string" ? record.url : record.config.type === "remote" ? record.config.url : undefined,
        command: Array.isArray(record.command)
          ? record.command.filter((part): part is string => typeof part === "string")
          : record.config.type === "local"
            ? record.config.command
            : undefined,
        config: record.config,
        installedAt: typeof record.installedAt === "number" ? record.installedAt : Date.now(),
        updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
      },
    ]
  })
}

function readStatuses(result: unknown): Map<string, ReturnType<typeof normalizeStatus>> {
  const data = Array.isArray(result)
    ? result
    : isRecord(result) && Array.isArray(result.data)
      ? result.data
      : []
  const statuses = new Map<string, ReturnType<typeof normalizeStatus>>()
  for (const item of data) {
    if (!isRecord(item) || typeof item.name !== "string") continue
    statuses.set(item.name, normalizeStatus(item))
  }
  return statuses
}

function recordToServer(record: ManagedRecord, status: ReturnType<typeof normalizeStatus>): InstalledServer {
  return {
    serverName: record.serverName,
    connectorId: record.connectorId,
    connectorName: record.connectorName,
    vendor: record.vendor,
    icon: record.icon,
    category: record.category,
    serverKey: record.serverKey,
    authMode: record.authMode,
    transport: record.transport,
    url: record.url,
    command: record.command,
    status,
    disabled: status.status === "disabled" || record.config.disabled === true,
    managed: true,
    installedAt: record.installedAt,
    updatedAt: record.updatedAt,
  }
}

export default Plugin.define({
  id: "mcp-connector",
  async setup(ctx) {
    let managed = readRecords(await ctx.storage.get(INSTALLS_KEY))

    const store = {
      get: (key: string) => ctx.storage.get(key),
      set: async (key: string, value: unknown) => {
        await ctx.storage.set(key, value as never)
      },
    }

    const save = async () => {
      await ctx.storage.set(INSTALLS_KEY, compact(managed) as never)
    }

    // A transform is replayed on every registry rebuild. It is the only way a
    // plugin may own MCP servers, and it keeps our records the source of truth
    // for the servers this plugin installed.
    await ctx.mcp.transform((editor) => {
      for (const record of managed) editor.set(record.serverName, record.config)
    })

    const statuses = async () => readStatuses(await ctx.mcp.list())

    const install = async (input: InstallInput): Promise<InstallResult> => {
      const catalog = await loadCatalog(store, { url: input.registryUrl })
      const connector = catalog.connectors.find((candidate) => candidate.id === input.connectorId)
      if (!connector) throw new Error(`Connector "${input.connectorId}" is not in the catalog.`)

      const missing = missingFields(connector, input.credentials)
      if (missing.length > 0) {
        throw new Error(`Missing required fields: ${missing.map((field) => field.label).join(", ")}`)
      }

      const built = buildServerConfigs(connector, input.serverKeys, input.credentials)
      const current = await statuses()
      for (const server of built) {
        const owned = managed.some((record) => record.serverName === server.serverName)
        if (!owned && current.has(server.serverName)) {
          throw new Error(
            `An MCP server named "${server.serverName}" already exists and is not managed by MCP Connector.`,
          )
        }
      }

      const now = Date.now()
      for (const server of built) {
        const existing = managed.find((record) => record.serverName === server.serverName)
        const record: ManagedRecord = {
          serverName: server.serverName,
          connectorId: connector.id,
          connectorName: connector.name,
          vendor: connector.vendor,
          icon: connector.icon,
          category: connector.category,
          serverKey: server.serverKey,
          authMode: connector.auth?.mode ?? "none",
          transport:
            server.config.type === "local"
              ? "stdio"
              : (connector.servers.find((item) => item.serverKey === server.serverKey)?.transport ?? "streamable-http"),
          url: server.config.type === "remote" ? server.config.url : undefined,
          command: server.config.type === "local" ? server.config.command : undefined,
          config: server.config,
          installedAt: existing?.installedAt ?? now,
          updatedAt: now,
        }
        managed = [...managed.filter((item) => item.serverName !== server.serverName), record]
      }

      await save()
      await ctx.mcp.reload()
      return {
        servers: built.map((server) => server.serverName),
        needsAuth:
          connector.auth?.mode === "oauth2-pkce" ? built.map((server) => server.serverName) : [],
      }
    }

    await ctx.rpc.register(McpConnectorRpc, {
      catalogList: async (raw) => {
        const input = raw as CatalogListInput
        const catalog = await loadCatalog(store, { url: input.registryUrl, refresh: input.refresh === true })
        const connectors = catalog.connectors.map((connector) => compact(toSummary(connector)))
        const categories = [...new Set(connectors.map((connector) => connector.category).filter((value): value is string => Boolean(value)))]
        categories.sort((a, b) => a.localeCompare(b, "zh-Hans-CN"))
        return {
          connectors,
          categories,
          fetchedAt: catalog.fetchedAt,
          source: catalog.url,
          ...(catalog.stale === true ? { stale: true } : {}),
          ...(catalog.warning ? { warning: catalog.warning } : {}),
        }
      },
      catalogGet: async (raw) => {
        const input = raw as CatalogGetInput
        const catalog = await loadCatalog(store, { url: input.registryUrl })
        const connector = catalog.connectors.find((candidate) => candidate.id === input.id)
        if (!connector) throw new Error(`Connector "${input.id}" is not in the catalog.`)
        return compact({ connector, fields: fieldsFor(connector) })
      },
      installedList: async () => {
        const current = await statuses()
        const servers: InstalledServer[] = managed.map((record) =>
          recordToServer(record, current.get(record.serverName) ?? { status: record.config.disabled ? "disabled" : "pending" }),
        )

        const owned = new Set(managed.map((record) => record.serverName))
        for (const [name, status] of current) {
          if (owned.has(name)) continue
          servers.push({
            serverName: name,
            authMode: "none",
            transport: "remote",
            status,
            disabled: status.status === "disabled",
            managed: false,
          })
        }

        servers.sort((a, b) => {
          if (a.managed !== b.managed) return a.managed ? -1 : 1
          return (a.connectorName ?? a.serverName).localeCompare(b.connectorName ?? b.serverName, "zh-Hans-CN")
        })

        const payload: InstalledPayload = { servers, fetchedAt: Date.now() }
        return compact(payload)
      },
      install: async (raw) => install(raw as InstallInput),
      remove: async (raw) => {
        const input = raw as RemoveInput
        const wanted = new Set(input.serverNames)
        const removed = managed.filter((record) => wanted.has(record.serverName)).map((record) => record.serverName)
        if (removed.length === 0) return { removed } satisfies RemoveResult
        managed = managed.filter((record) => !wanted.has(record.serverName))
        await save()
        await ctx.mcp.reload()
        return { removed } satisfies RemoveResult
      },
      setEnabled: async (raw) => {
        const input = raw as ToggleInput
        const record = managed.find((item) => item.serverName === input.serverName)
        if (!record) throw new Error(`"${input.serverName}" is not managed by MCP Connector.`)

        const next = { ...record.config, disabled: !input.enabled } as Mcp.ServerConfig
        managed = managed.map((item) =>
          item.serverName === input.serverName ? { ...item, config: next, updatedAt: Date.now() } : item,
        )
        await save()
        await ctx.mcp.reload()
        return { serverName: input.serverName, enabled: input.enabled } satisfies ToggleResult
      },
    })
  },
})
