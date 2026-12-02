import type { Mcp } from "@opencode/plugin"
import type {
  AuthMode,
  CatalogAuth,
  CatalogConnector,
  CatalogServer,
  CatalogSummary,
  CredentialField,
  McpStatus,
} from "../types.ts"

const AUTH_MODES = new Set<AuthMode>(["none", "api-key", "bearer", "oauth2-pkce"])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : []

const recordOfStrings = (value: unknown): Record<string, string> | undefined => {
  if (!isRecord(value)) return undefined
  const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

/** The registry is shared with DSH; keep its copy readable inside OpenCode. */
const clean = (value: string | undefined): string | undefined => {
  if (!value) return value
  return value
    .replace(/\bDeepSeek Harness\b/gi, "OpenCode")
    .replace(/\bDSH\b/g, "OpenCode")
    .replace(/\bdsh\b/g, "OpenCode")
}

const authMode = (auth: CatalogAuth | undefined): AuthMode => {
  const mode = auth?.mode
  return mode && AUTH_MODES.has(mode) ? mode : "none"
}

function parseAuth(raw: unknown): CatalogAuth | undefined {
  if (!isRecord(raw)) return undefined
  const mode = text(raw.mode) as AuthMode | undefined
  return {
    mode: mode && AUTH_MODES.has(mode) ? mode : "none",
    credentialName: text(raw.credentialName),
    credentialPlaceholder: text(raw.credentialPlaceholder),
    credentialDescription: clean(text(raw.credentialDescription)),
    credentialHelpLabel: clean(text(raw.credentialHelpLabel)),
    credentialHelpUrl: text(raw.credentialHelpUrl),
    credentialFields: parseFields(raw.credentialFields),
    headerCredentialFields: parseFields(raw.headerCredentialFields),
    apiKeyHeader: text(raw.apiKeyHeader),
    issuer: text(raw.issuer),
    scope: text(raw.scope),
    clientName: text(raw.clientName),
  }
}

function parseFields(raw: unknown): CredentialField[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const fields = raw
    .filter(isRecord)
    .map((field): CredentialField | undefined => {
      const key = text(field.key)
      const label = text(field.label)
      if (!key || !label) return undefined
      return {
        key,
        label: clean(label) ?? label,
        placeholder: text(field.placeholder),
        description: clean(text(field.description)),
        required: field.required === true,
        secret: field.secret === true,
      }
    })
    .filter((field): field is CredentialField => Boolean(field))
  return fields.length > 0 ? fields : undefined
}

function parseServer(raw: unknown): CatalogServer | undefined {
  if (!isRecord(raw)) return undefined
  const serverKey = text(raw.serverKey)
  const serverName = text(raw.serverName)
  const transport = text(raw.transport)
  if (!serverKey || !serverName || !transport) return undefined

  const url = text(raw.url)
  const command = text(raw.command)
  if (transport === "stdio" && !command) return undefined
  if (transport !== "stdio" && !url) return undefined

  return {
    serverKey,
    serverName,
    transport,
    url,
    command,
    args: stringList(raw.args),
    env: recordOfStrings(raw.env),
    headers: recordOfStrings(raw.headers),
    credentialBindings: recordOfStrings(raw.credentialBindings),
    headerCredentialBindings: recordOfStrings(raw.headerCredentialBindings),
  }
}

/** Validate one registry row and drop the parts OpenCode cannot use. */
export function normalizeConnector(raw: unknown): CatalogConnector | undefined {
  if (!isRecord(raw)) return undefined
  const id = text(raw.id)
  const name = text(raw.name)
  if (!id || !name) return undefined

  const servers = Array.isArray(raw.servers)
    ? raw.servers.map(parseServer).filter((server): server is CatalogServer => Boolean(server))
    : []
  if (servers.length === 0) return undefined

  return {
    schemaVersion: typeof raw.schemaVersion === "number" ? raw.schemaVersion : undefined,
    id,
    name: clean(name) ?? name,
    vendor: clean(text(raw.vendor)),
    icon: text(raw.icon),
    category: text(raw.category),
    summary: clean(text(raw.summary)),
    description: clean(text(raw.description)),
    tags: stringList(raw.tags),
    published: raw.published !== false,
    featured: raw.featured === true,
    homepage: text(raw.homepage),
    auth: parseAuth(raw.auth),
    servers,
    prompts: Array.isArray(raw.prompts)
      ? raw.prompts
          .filter(isRecord)
          .map((prompt) => {
            const title = text(prompt.title)
            const body = text(prompt.text)
            if (!title || !body) return undefined
            return { title, text: body, server: text(prompt.server) }
          })
          .filter((prompt): prompt is { title: string; text: string; server: string | undefined } => Boolean(prompt))
      : undefined,
  }
}

/**
 * RPC output is validated as JSON, and `undefined` is not a JSON value. The
 * normalizers keep optional keys as `undefined` for convenience, so strip them
 * at the wire boundary instead of sprinkling conditionals everywhere.
 */
export function compact<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => compact(item)).filter((item) => item !== undefined) as T
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue
      out[key] = compact(item)
    }
    return out as T
  }
  return value
}

export function toSummary(connector: CatalogConnector): CatalogSummary {
  return {
    id: connector.id,
    name: connector.name,
    vendor: connector.vendor,
    icon: connector.icon,
    category: connector.category,
    summary: connector.summary,
    tags: connector.tags ?? [],
    authMode: authMode(connector.auth),
    featured: connector.featured === true,
    serverCount: connector.servers.length,
    homepage: connector.homepage,
  }
}

/** The credential inputs a connector needs, in display order. */
export function fieldsFor(connector: CatalogConnector): CredentialField[] {
  const auth = connector.auth
  const mode = authMode(auth)
  if (mode === "none" || mode === "oauth2-pkce") return []

  if (auth?.headerCredentialFields?.length) return [...auth.headerCredentialFields]
  if (auth?.credentialFields?.length) return [...auth.credentialFields]

  return [
    {
      key: "__token",
      label: auth?.credentialName ?? (mode === "bearer" ? "Access token" : "API key"),
      placeholder: auth?.credentialPlaceholder,
      description: auth?.credentialDescription,
      required: true,
      secret: true,
    },
  ]
}

export function missingFields(connector: CatalogConnector, credentials: Readonly<Record<string, string>>): CredentialField[] {
  return fieldsFor(connector).filter((field) => field.required === true && !credentials[field.key]?.trim())
}

function credentialValue(credentials: Readonly<Record<string, string>>, key: string): string | undefined {
  const direct = credentials[key]?.trim()
  if (direct) return direct
  // A synthesized field (`__token`) may not match a registry binding key.
  // With one value in the form there is no ambiguity about which one it is.
  const values = Object.values(credentials)
    .map((value) => value.trim())
    .filter(Boolean)
  return values.length === 1 ? values[0] : undefined
}

const expand = (value: string, credentials: Readonly<Record<string, string>>): string =>
  value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_match, key: string) => credentials[key] ?? "")

export interface BuiltServer {
  readonly serverKey: string
  readonly serverName: string
  readonly config: Mcp.ServerConfig
}

function buildLocal(
  connector: CatalogConnector,
  server: CatalogServer,
  credentials: Readonly<Record<string, string>>,
): Mcp.ServerConfig {
  if (!server.command) throw new Error(`Server "${server.serverName}" has no command.`)
  const command = [server.command, ...(server.args ?? [])]
  const environment: Record<string, string> = {}
  for (const [key, value] of Object.entries(server.env ?? {})) environment[key] = expand(value, credentials)

  const bindings = server.credentialBindings ?? {}
  for (const [key, field] of Object.entries(bindings)) {
    const value = credentialValue(credentials, field)
    if (value) environment[key] = value
  }

  const mode = authMode(connector.auth)
  if (Object.keys(bindings).length === 0 && (mode === "bearer" || mode === "api-key")) {
    const value = credentialValue(credentials, "__token")
    if (value) environment[mode === "bearer" ? "BEARER_TOKEN" : "API_KEY"] = value
  }

  return {
    type: "local",
    command,
    ...(Object.keys(environment).length > 0 ? { environment } : {}),
    disabled: false,
  }
}

function buildRemote(
  connector: CatalogConnector,
  server: CatalogServer,
  credentials: Readonly<Record<string, string>>,
): Mcp.ServerConfig {
  if (!server.url) throw new Error(`Server "${server.serverName}" has no URL.`)
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(server.headers ?? {})) headers[key] = expand(value, credentials)

  const mode = authMode(connector.auth)
  const headerBindings = server.headerCredentialBindings ?? {}
  for (const [key, field] of Object.entries(headerBindings)) {
    const value = credentialValue(credentials, field)
    if (value) headers[key] = value
  }

  if (mode === "bearer" && Object.keys(headerBindings).length === 0) {
    const value = credentialValue(credentials, "__token")
    if (value) headers.Authorization = `Bearer ${value}`
  }

  if (mode === "api-key" && Object.keys(headerBindings).length === 0) {
    const value = credentialValue(credentials, "__token")
    if (value) headers[connector.auth?.apiKeyHeader ?? "Authorization"] = value
  }

  return {
    type: "remote",
    url: server.url,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    disabled: false,
    ...(mode === "oauth2-pkce" ? { oauth: {} } : {}),
  }
}

/** Turn catalog servers plus user credentials into OpenCode MCP configs. */
export function buildServerConfigs(
  connector: CatalogConnector,
  serverKeys: readonly string[],
  credentials: Readonly<Record<string, string>>,
): BuiltServer[] {
  const selected = new Set(serverKeys.length > 0 ? serverKeys : connector.servers.map((server) => server.serverKey))
  const servers = connector.servers.filter((server) => selected.has(server.serverKey))
  if (servers.length === 0) throw new Error("No server was selected.")

  return servers.map((server) => ({
    serverKey: server.serverKey,
    serverName: server.serverName,
    config: server.transport === "stdio" ? buildLocal(connector, server, credentials) : buildRemote(connector, server, credentials),
  }))
}

export function normalizeStatus(raw: unknown): McpStatus {
  if (!isRecord(raw)) return { status: "pending" }
  const status = isRecord(raw.status) ? text(raw.status.status) : text(raw.status)
  const error = isRecord(raw.status) ? text(raw.status.error) : undefined
  switch (status) {
    case "connected":
      return { status: "connected" }
    case "disabled":
      return { status: "disabled" }
    case "failed":
      return { status: "failed", error }
    case "needs_auth":
      return { status: "needs_auth", error }
    default:
      return { status: "pending" }
  }
}
