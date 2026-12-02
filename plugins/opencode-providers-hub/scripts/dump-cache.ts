import { Database } from "bun:sqlite"

// Read the plugin's cached model list from the OpenCode kv table.
const db = new Database("C:\\Users\\DR\\.local\\share\\opencode\\opencode.db", { readonly: true })
const rows = db
  .query("select key, value from kv where key like '%models.v1%'")
  .all() as { key: string; value: string }[]

for (const row of rows) {
  const models = JSON.parse(row.value) as { id: string; owned_by?: string }[]
  const by: Record<string, number> = {}
  for (const model of models) {
    const slash = model.id.indexOf("/")
    const route = model.owned_by ?? (slash > 0 ? model.id.slice(0, slash) : "?")
    by[route] = (by[route] ?? 0) + 1
  }
  console.log(row.key)
  console.log("  total", models.length, by)
}
