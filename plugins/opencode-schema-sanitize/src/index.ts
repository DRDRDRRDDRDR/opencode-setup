import { appendFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Plugin } from "@opencode/plugin"

/**
 * opencode-schema-sanitize
 *
 * Some OpenAI-compatible gateways validate tool JSON schemas strictly and reject
 * a request when a schema carries `"required": null` instead of an array. Several
 * tools serialized by OpenCode hit that path, and AgentRouter answers with:
 *
 *   Invalid schema for function 'X': at '/required': null is not of type "array"
 *
 * This hook rewrites `required: null` to `required: []` on the outgoing tool list
 * only, never on persisted config or history.
 */

// Debug log location. Resolved at runtime so the plugin installs anywhere:
// $SCHEMA_SANITIZE_LOG wins, otherwise <tmpdir>/opencode-schema-sanitize.log.
// Logging is best effort; a read-only temp dir must never break the hooks.
const LOG = process.env.SCHEMA_SANITIZE_LOG || join(tmpdir(), "opencode-schema-sanitize.log")

function log(line: string) {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`)
  } catch {
    try {
      mkdirSync(join(tmpdir(), "opencode"), { recursive: true })
    } catch {}
  }
}

type Json = unknown

function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// Recursively normalizes schema objects: `required: null` becomes `[]`, and
// non-string entries are dropped from `required` arrays.
function normalizeRequired(node: Json, seen: WeakSet<object> = new WeakSet(), fixes: { count: number } = { count: 0 }): Json {
  if (Array.isArray(node)) {
    return node.map((item) => normalizeRequired(item, seen, fixes))
  }
  if (!isRecord(node)) return node
  if (seen.has(node)) return node
  seen.add(node)

  for (const [key, value] of Object.entries(node)) {
    if (key === "required") {
      if (value === null || value === undefined) {
        node[key] = []
        fixes.count++
        continue
      }
      if (Array.isArray(value)) {
        node[key] = value.filter((entry) => typeof entry === "string")
        fixes.count++
        continue
      }
    }
    node[key] = normalizeRequired(value, seen, fixes)
  }

  // An object schema without `required` is serialized downstream as
  // `"required": null`, which the gateway rejects. An explicit empty array keeps
  // the same meaning and stays valid JSON Schema.
  if (node["type"] === "object" && !("required" in node) && isRecord(node["properties"])) {
    node["required"] = []
    fixes.count++
  }

  return node
}

export default Plugin.define({
  id: "schema-sanitize",
  async setup(ctx) {
    log("setup called")

    const fix = (kind: string, tools: unknown) => {
      if (!isRecord(tools)) {
        log(`${kind}: tools not a record (${typeof tools})`)
        return
      }
      const names = Object.keys(tools)
      const fixes = { count: 0 }
      for (const [name, tool] of Object.entries(tools)) {
        if (!isRecord(tool)) continue
        for (const field of ["input", "parameters", "schema"]) {
          if (field in tool) {
            const before = fixes.count
            tool[field] = normalizeRequired(tool[field], new WeakSet(), fixes)
            if (fixes.count > before && (name === "goal_tree" || name === "todoread")) {
              log(`${kind}: fixed ${field} on ${name}`)
            }
          }
        }
      }
      log(`${kind}: ${names.length} tools, ${fixes.count} required fixes`)
    }

    await ctx.session.hook("context", (event) => fix("context", event.tools))
    await ctx.session.hook("generate", (event) => fix("generate", event.tools))
    await ctx.session.hook("compaction", (event) => fix("compaction", event.tools))
    log("hooks registered")
  },
})
