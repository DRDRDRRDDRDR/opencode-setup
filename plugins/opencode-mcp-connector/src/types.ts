/**
 * Shared types for the MCP Connector plugin.
 *
 * The server part turns the public connector registry into these shapes, and the
 * window renders them. Keeping the wire shapes here means the GUI never has to
 * know how a particular registry version is laid out.
 */

export type AuthMode = "none" | "api-key" | "bearer" | "oauth2-pkce"

export type Transport = "streamable-http" | "sse" | "stdio" | string

export interface CredentialField {
  readonly key: string
  readonly label: string
  readonly placeholder?: string
  readonly description?: string
  readonly required?: boolean
  readonly secret?: boolean
}

export interface CatalogServer {
  readonly serverKey: string
  readonly serverName: string
  readonly transport: Transport
  readonly url?: string
  readonly command?: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly headers?: Readonly<Record<string, string>>
  readonly credentialBindings?: Readonly<Record<string, string>>
  readonly headerCredentialBindings?: Readonly<Record<string, string>>
}

export interface CatalogAuth {
  readonly mode?: AuthMode
  readonly credentialName?: string
  readonly credentialPlaceholder?: string
  readonly credentialDescription?: string
  readonly credentialHelpLabel?: string
  readonly credentialHelpUrl?: string
  readonly credentialFields?: readonly CredentialField[]
  readonly headerCredentialFields?: readonly CredentialField[]
  readonly apiKeyHeader?: string
  readonly issuer?: string
  readonly scope?: string
  readonly clientName?: string
}

export interface CatalogPrompt {
  readonly title: string
  readonly text: string
  readonly server?: string
}

export interface CatalogConnector {
  readonly schemaVersion?: number
  readonly id: string
  readonly name: string
  readonly vendor?: string
  readonly icon?: string
  readonly category?: string
  readonly summary?: string
  readonly description?: string
  readonly tags?: readonly string[]
  readonly published?: boolean
  readonly featured?: boolean
  readonly homepage?: string
  readonly auth?: CatalogAuth
  readonly servers: readonly CatalogServer[]
  readonly prompts?: readonly CatalogPrompt[]
}

/** A catalog row: everything a card needs, and nothing it does not. */
export interface CatalogSummary {
  readonly id: string
  readonly name: string
  readonly vendor?: string
  readonly icon?: string
  readonly category?: string
  readonly summary?: string
  readonly tags: readonly string[]
  readonly authMode: AuthMode
  readonly featured: boolean
  readonly serverCount: number
  readonly homepage?: string
}

export interface CatalogPayload {
  readonly connectors: readonly CatalogSummary[]
  readonly categories: readonly string[]
  readonly fetchedAt: number
  readonly source: string
  readonly stale?: boolean
  readonly warning?: string
}

export interface ConnectorPayload {
  readonly connector: CatalogConnector
  readonly fields: readonly CredentialField[]
}

export interface McpStatus {
  readonly status: "connected" | "pending" | "disabled" | "failed" | "needs_auth"
  readonly error?: string
}

/** One MCP server as the window shows it, managed by this plugin or not. */
export interface InstalledServer {
  readonly serverName: string
  readonly connectorId?: string
  readonly connectorName?: string
  readonly vendor?: string
  readonly icon?: string
  readonly category?: string
  readonly serverKey?: string
  readonly authMode: AuthMode
  readonly transport: Transport
  readonly url?: string
  readonly command?: readonly string[]
  readonly status: McpStatus
  readonly disabled: boolean
  readonly managed: boolean
  readonly installedAt?: number
  readonly updatedAt?: number
}

export interface InstalledPayload {
  readonly servers: readonly InstalledServer[]
  readonly fetchedAt: number
}

export interface InstallInput {
  readonly connectorId: string
  readonly serverKeys: readonly string[]
  readonly credentials: Readonly<Record<string, string>>
  readonly registryUrl?: string
}

export interface InstallResult {
  readonly servers: readonly string[]
  readonly needsAuth: readonly string[]
}

export interface RemoveInput {
  readonly serverNames: readonly string[]
}

export interface RemoveResult {
  readonly removed: readonly string[]
}

export interface ToggleInput {
  readonly serverName: string
  readonly enabled: boolean
}

export interface ToggleResult {
  readonly serverName: string
  readonly enabled: boolean
}

export interface CatalogListInput {
  readonly registryUrl?: string
  readonly refresh?: boolean
}

export interface CatalogGetInput {
  readonly id: string
  readonly registryUrl?: string
}
