import { spawnSync } from "node:child_process"

const CLI = "C:\\Users\\DR\\.bun\\bin\\opencode.exe"

function hub(method: string, payload: unknown = {}): any {
  const data = JSON.stringify({ input: { method, payload } })
  const r = spawnSync(
    CLI,
    ["api", "rpc.call", "--param", "rpcID=providers-hub", "--param", "method=call", "--data", data],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  const out = (r.stdout ?? "").trim()
  try {
    return JSON.parse(out).output.result.result
  } catch {
    return { ok: false, error: { message: out.slice(0, 200) } }
  }
}

function check(label: string, result: any) {
  const ok = result?.ok !== false
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${ok ? "" : " :: " + (result?.error?.message ?? "")}`)
  return ok
}

const trae = hub("account.list", { provider: "trae" }).value?.accounts?.[0]
const buddy = hub("model.list", { provider: "buddy" }).value?.models ?? []
const model = buddy.find((m: any) => !m.disabled)

check("account.refresh", hub("account.refresh", { accountId: trae.id }))
check("account.retest", hub("account.retest", { accountId: trae.id }))
check("account.reset", hub("account.reset", { accountId: trae.id }))
check(
  "account.reorder",
  hub("account.reorder", { provider: "trae", orderedIds: hub("account.list", { provider: "trae" }).value.accounts.map((a: any) => a.id) }),
)
check("model.disable", hub("model.setDisabled", { provider: "buddy", modelId: model.id, disabled: true }))
check("model.enable", hub("model.setDisabled", { provider: "buddy", modelId: model.id, disabled: false }))
check("panelEntry.set", hub("panelEntry.set", { entry: "sidebar" }))
check("usage.autoCheckin", hub("usage.autoCheckin", { enabled: true }))
check("nativeSearch.setEnabled", hub("nativeSearch.setEnabled", { enabled: true }))
check("sessionBalance.setEnabled", hub("sessionBalance.setEnabled", { enabled: true }))
check("aggregate.setOrderMode", hub("aggregate.setOrderMode", { mode: "expiry" }))
check("backup.status", hub("backup.status"))
