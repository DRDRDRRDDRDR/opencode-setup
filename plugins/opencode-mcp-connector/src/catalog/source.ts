import { DEFAULT_REGISTRY_URL } from "../constants.ts"
import type { CatalogConnector } from "../types.ts"
import { compact, normalizeConnector } from "./normalize.ts"

const CACHE_KEY = "catalog.v1"
const CACHE_TTL_MS = 6 * 60 * 60 * 1000

interface CatalogStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

interface CatalogCache {
  readonly url: string
  readonly fetchedAt: number
  readonly connectors: readonly CatalogConnector[]
}

export interface LoadedCatalog {
  readonly url: string
  readonly fetchedAt: number
  readonly connectors: readonly CatalogConnector[]
  readonly stale?: boolean
  readonly warning?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function parseCache(raw: unknown): CatalogCache | undefined {
  if (!isRecord(raw)) return undefined
  const url = typeof raw.url === "string" ? raw.url : undefined
  const fetchedAt = typeof raw.fetchedAt === "number" ? raw.fetchedAt : undefined
  const connectors = Array.isArray(raw.connectors)
    ? raw.connectors.map(normalizeConnector).filter((connector): connector is CatalogConnector => Boolean(connector))
    : undefined
  if (!url || !fetchedAt || !connectors || connectors.length === 0) return undefined
  return { url, fetchedAt, connectors }
}

async function fetchCatalog(url: string, signal?: AbortSignal): Promise<CatalogCache> {
  const response = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "opencode-mcp-connector" },
    signal: signal ?? AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Registry returned HTTP ${response.status}.`)

  const body: unknown = await response.json()
  if (!isRecord(body) || !Array.isArray(body.connectors)) {
    throw new Error("Registry response is not a connector catalog.")
  }

  const connectors = body.connectors
    .map(normalizeConnector)
    .filter((connector): connector is CatalogConnector => connector !== undefined && connector.published !== false)
  if (connectors.length === 0) throw new Error("Registry catalog is empty.")

  return { url, fetchedAt: Date.now(), connectors }
}

/**
 * Read the registry, preferring a cache younger than six hours.
 *
 * A failed refresh never destroys a usable cache: the window gets the stale
 * rows plus a warning it can show above the catalog.
 */
export async function loadCatalog(
  store: CatalogStore,
  options: { readonly url?: string; readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
): Promise<LoadedCatalog> {
  const url = options.url?.trim() || DEFAULT_REGISTRY_URL
  const cached = parseCache(await store.get(CACHE_KEY))
  const fresh = cached?.url === url && Date.now() - cached.fetchedAt < CACHE_TTL_MS

  if (fresh && options.refresh !== true) {
    return { url, fetchedAt: cached.fetchedAt, connectors: cached.connectors }
  }

  try {
    const next = await fetchCatalog(url, options.signal)
    await store.set(CACHE_KEY, compact(next))
    return next
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (cached?.url === url) {
      return {
        url,
        fetchedAt: cached.fetchedAt,
        connectors: cached.connectors,
        stale: true,
        warning: message,
      }
    }
    throw error
  }
}
