import { Rpc } from "@opencode/plugin/rpc"

const object = (properties: Record<string, unknown>, required: readonly string[] = []) =>
  ({
    type: "object",
    properties,
    required,
    additionalProperties: true,
  }) as const

const settings = object(
  {
    enabled: { type: "boolean" },
    model: { type: "string" },
    baseURL: { type: "string" },
  },
  ["enabled", "model"],
)

/**
 * RPC surface between the OpenCode window and the hosted DSH providers hub.
 *
 * `call` forwards one Jet Hub management request (the same methods the DSH
 * panel uses: account.*, credits.*, login.*, provider.*, model.*, gateway.*)
 * to the hub's own HTTP handler, which the compatibility host captured at
 * boot. Keeping one generic method means new hub methods need no plugin change.
 *
 * The vision methods manage the existing luma-mcp server the plugin registers,
 * so the image-understanding model can be switched from Settings.
 */
export const ProvidersHubRpc = Rpc.define({
  id: "providers-hub",
  methods: {
    call: {
      input: {
        type: "object",
        properties: {
          method: { type: "string" },
          payload: { type: "object", additionalProperties: true },
        },
        required: ["method"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          result: { type: "object", additionalProperties: true },
        },
        required: ["result"],
        additionalProperties: true,
      },
    },
    visionGet: {
      input: object({}),
      output: object({ settings, available: { type: "boolean" } }, ["settings", "available"]),
    },
    visionSet: {
      input: object({
        enabled: { type: "boolean" },
        model: { type: "string" },
      }),
      output: object({ settings }, ["settings"]),
    },
    visionModels: {
      input: object({}),
      output: object({ models: { type: "array", items: { type: "object", additionalProperties: true } } }, ["models"]),
    },
    readFile: {
      input: object({ path: { type: "string" } }, ["path"]),
      output: object({ text: { type: "string" } }, ["text"]),
    },
  },
  events: {},
})
