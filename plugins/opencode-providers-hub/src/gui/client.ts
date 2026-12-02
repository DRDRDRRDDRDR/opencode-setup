import type { Context } from "@opencode/plugin/gui"
import { ProvidersHubRpc } from "../rpc.ts"

type Envelope =
  | { readonly ok: true; readonly value?: unknown }
  | { readonly ok: false; readonly error?: { readonly message?: string; readonly code?: string } }

/** Turn anything thrown by the RPC layer into a message a human can act on. */
export function describeError(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  if (cause && typeof cause === "object") {
    const record = cause as { message?: unknown; _tag?: unknown; type?: unknown; code?: unknown }
    if (typeof record.message === "string" && record.message) return record.message
    if (typeof record._tag === "string") return record._tag
    if (typeof record.type === "string") return record.type
    try {
      return JSON.stringify(cause).slice(0, 300)
    } catch {
      return "未知错误"
    }
  }
  return String(cause)
}

/**
 * Call one Jet Hub management method through the plugin's RPC bridge.
 *
 * The GUI client resolves with the method's output directly, while the CLI
 * prints `{ output: ... }`; both shapes are unwrapped here so callers only deal
 * with the hub's `{ ok, value }` envelope.
 */
export async function hub(ctx: Context, method: string, payload: unknown = {}): Promise<any> {
  const rpc = ctx.client.rpc(ProvidersHubRpc)

  let response: unknown
  try {
    response = await rpc.call({ method, payload: payload as Record<string, unknown> })
  } catch (cause) {
    throw new Error(`${method}: ${describeError(cause)}`)
  }

  const top = response as { output?: unknown; result?: unknown }
  const output = (top && typeof top === "object" && "output" in top ? top.output : top) as
    | { result?: unknown }
    | undefined

  let envelope = output?.result as Envelope | undefined
  // The hub handler answers `{ type, rpcId, result }`; unwrap that too.
  if (envelope && typeof envelope === "object" && "result" in (envelope as object)) {
    envelope = (envelope as { result?: Envelope }).result
  }

  if (!envelope || typeof envelope !== "object") {
    throw new Error(`${method}: 返回值为空（${describeError(response)}）`)
  }
  if (envelope.ok === false) {
    throw new Error(envelope.error?.message ?? `${method} 失败`)
  }
  return envelope.value
}

export function formatTime(value: number | undefined): string {
  if (!value) return "—"
  try {
    return new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))
  } catch {
    return new Date(value).toLocaleString()
  }
}

export function formatRelative(value: number | undefined): string {
  if (!value) return "—"
  const diff = value - Date.now()
  const abs = Math.abs(diff)
  const unit =
    abs > 86400000
      ? `${Math.round(abs / 86400000)} 天`
      : abs > 3600000
        ? `${Math.round(abs / 3600000)} 小时`
        : `${Math.max(1, Math.round(abs / 60000))} 分钟`
  return diff >= 0 ? `${unit}后过期` : `${unit}前过期`
}
