import { Rpc } from "@opencode/plugin/rpc"

/**
 * RPC contract between the server part (src/index.ts) and the desktop window.
 *
 * The schemas stay permissive on purpose: the catalog is third-party data and
 * the window already renders a typed view of it. The contract pins the method
 * names and the few fields the window depends on.
 */
const object = (properties: Record<string, unknown>, required: readonly string[] = []) =>
  ({
    type: "object",
    properties,
    required,
    additionalProperties: true,
  }) as const

const stringArray = { type: "array", items: { type: "string" } } as const

export const McpConnectorRpc = Rpc.define({
  id: "mcp-connector",
  methods: {
    catalogList: {
      input: object({
        registryUrl: { type: "string" },
        refresh: { type: "boolean" },
      }),
      output: object(
        {
          connectors: { type: "array", items: { type: "object", additionalProperties: true } },
          categories: stringArray,
          fetchedAt: { type: "number" },
          source: { type: "string" },
          stale: { type: "boolean" },
          warning: { type: "string" },
        },
        ["connectors", "categories", "fetchedAt", "source"],
      ),
    },
    catalogGet: {
      input: object({ id: { type: "string" }, registryUrl: { type: "string" } }, ["id"]),
      output: object({
        connector: { type: "object", additionalProperties: true },
        fields: { type: "array", items: { type: "object", additionalProperties: true } },
      }, ["connector", "fields"]),
    },
    installedList: {
      input: object({}),
      output: object(
        {
          servers: { type: "array", items: { type: "object", additionalProperties: true } },
          fetchedAt: { type: "number" },
        },
        ["servers", "fetchedAt"],
      ),
    },
    install: {
      input: object(
        {
          connectorId: { type: "string" },
          serverKeys: stringArray,
          credentials: { type: "object", additionalProperties: { type: "string" } },
          registryUrl: { type: "string" },
        },
        ["connectorId", "serverKeys", "credentials"],
      ),
      output: object({ servers: stringArray, needsAuth: stringArray }, ["servers", "needsAuth"]),
    },
    remove: {
      input: object({ serverNames: stringArray }, ["serverNames"]),
      output: object({ removed: stringArray }, ["removed"]),
    },
    setEnabled: {
      input: object({ serverName: { type: "string" }, enabled: { type: "boolean" } }, ["serverName", "enabled"]),
      output: object({ serverName: { type: "string" }, enabled: { type: "boolean" } }, ["serverName", "enabled"]),
    },
  },
  events: {},
})
