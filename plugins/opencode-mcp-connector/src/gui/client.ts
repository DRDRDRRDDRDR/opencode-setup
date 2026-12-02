import type { Context } from "@opencode/plugin/gui"
import { McpConnectorRpc } from "../rpc.ts"
import type {
  CatalogGetInput,
  CatalogPayload,
  ConnectorPayload,
  InstallInput,
  InstallResult,
  InstalledPayload,
  RemoveInput,
  RemoveResult,
  ToggleInput,
  ToggleResult,
} from "../types.ts"

export const rpc = (ctx: Context) => ctx.client.rpc(McpConnectorRpc)

export async function catalogList(ctx: Context, input: { registryUrl?: string; refresh?: boolean }): Promise<CatalogPayload> {
  return (await rpc(ctx).catalogList(input)) as CatalogPayload
}

export async function catalogGet(ctx: Context, input: CatalogGetInput): Promise<ConnectorPayload> {
  return (await rpc(ctx).catalogGet(input)) as ConnectorPayload
}

export async function installedList(ctx: Context): Promise<InstalledPayload> {
  return (await rpc(ctx).installedList({})) as InstalledPayload
}

export async function install(ctx: Context, input: InstallInput): Promise<InstallResult> {
  return (await rpc(ctx).install(input)) as InstallResult
}

export async function remove(ctx: Context, input: RemoveInput): Promise<RemoveResult> {
  return (await rpc(ctx).remove(input)) as RemoveResult
}

export async function setEnabled(ctx: Context, input: ToggleInput): Promise<ToggleResult> {
  return (await rpc(ctx).setEnabled(input)) as ToggleResult
}

/**
 * Start OpenCode's MCP connect flow. For an OAuth server this is what opens the
 * browser; for every other server it re-runs the connection attempt.
 *
 * The server list is rebuilt by `ctx.mcp.reload()` right before this runs, so a
 * freshly installed server can take a moment to appear. Retry briefly instead
 * of surfacing a transient "not found" to the user.
 */
export async function connectServer(ctx: Context, server: string): Promise<void> {
  const api = ctx.client.experimental.mcp
  let lastError: unknown

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await api.connect({ server })
      return
    } catch (cause) {
      lastError = cause
      await new Promise((resolve) => setTimeout(resolve, 500 + attempt * 500))
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export function formatTime(value: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
  } catch {
    return new Date(value).toLocaleString()
  }
}
