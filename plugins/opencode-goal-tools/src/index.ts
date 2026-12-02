import { Plugin } from "@opencode/plugin"

/**
 * opencode-goal-tools
 *
 * 让 agent 自己设置/暂停/恢复/清除会话 goal。
 *
 * 不实现 goal 引擎：写入走内置 `goal` 斜杠命令
 * （ctx.session.command({ name: "goal", text })），读取走内置 GoalPlugin
 * 暴露的进程内 RPC `opencode.goal` 的 `get`。
 *
 * 为什么需要：OpenCode 2.4.3 的 /goal 只能用户手动输入，agent 没有对应工具；
 * 内置 ProposeGoal 只是「模型提议、用户批准」，不能由 agent 直接启动。
 */

const RPC_ID = "opencode.goal"
const ACTIONS = ["set", "update", "pause", "resume", "clear", "status"] as const

type GoalState = {
  id?: string
  objective?: string
  status?: string
  reason?: string
  rounds?: number
  maxRounds?: number
  stalls?: number
} | null

/** 与内置 goal 的 RPC 定义一致。 */
const contract = {
  id: RPC_ID,
  methods: {
    get: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        anyOf: [
          { type: "null" },
          {
            type: "object",
            properties: {
              id: { type: "string" },
              objective: { type: "string" },
              status: { type: "string" },
              reason: { type: "string" },
              rounds: { type: "number" },
              maxRounds: { type: "number" },
              stalls: { type: "number" },
              updatedAt: { type: "number" },
            },
          },
        ],
      },
    },
  },
  events: {},
} as const

const inputSchema = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: [...ACTIONS],
      description:
        "set/update 创建或替换目标；pause/resume 暂停或继续；clear 删除；status 读取当前目标。",
    },
    objective: {
      type: "string",
      description: "action=set/update 时必填，一句话描述可验证的最终结果。",
    },
    sessionID: {
      type: "string",
      description: "目标会话 ID，默认当前会话。",
    },
  },
  required: ["action"],
  additionalProperties: false,
} as const

function describe(state: GoalState | undefined) {
  if (!state) return "当前会话没有已设置的 goal。"
  const out = [`状态: ${state.status ?? "unknown"}`, `目标: ${state.objective ?? "(空)"}`]
  if (typeof state.rounds === "number") {
    out.push(`轮次: ${state.rounds}${state.maxRounds ? " / " + state.maxRounds : ""}`)
  }
  if (typeof state.stalls === "number") out.push(`停滞次数: ${state.stalls}`)
  if (state.reason) out.push(`原因: ${state.reason}`)
  return out.join("\n")
}

export default Plugin.define({
  id: "goal-tools",
  async setup(ctx) {
    const read = async (sessionID: string): Promise<GoalState | undefined> => {
      try {
        const rpc = ctx.rpc(contract as never) as {
          get(input: { sessionID: string }): Promise<GoalState>
        }
        return await rpc.get({ sessionID })
      } catch {
        return undefined
      }
    }

    const run = async (sessionID: string, text: string) => {
      await ctx.session.command({ sessionID, name: "goal", text })
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "goal",
        description:
          "Set, inspect, pause, resume or clear this session's goal. " +
          "OpenCode's built-in goal engine keeps working toward the objective until its judge says it is met. " +
          "Use action=set when a task needs more than one step; set again to change the objective.",
        input: inputSchema as never,
        options: {},
        execute: async (input: unknown, context: { sessionID: string }) => {
          const args = (input ?? {}) as {
            action?: string
            objective?: string
            sessionID?: string
          }
          const action = String(args.action ?? "").toLowerCase()
          const target = args.sessionID?.trim() || context.sessionID

          if (!ACTIONS.includes(action as never)) {
            return { content: `错误：action 必须是 ${ACTIONS.join(" / ")} 之一。` }
          }

          try {
            if (action === "status") {
              const state = await read(target)
              if (state === undefined) {
                return {
                  content:
                    "读不到 goal 状态（内置 goal 的 RPC 未就绪）。可先 action=set 再 action=status 确认。",
                }
              }
              return { content: describe(state) }
            }

            if (action === "set" || action === "update") {
              const objective = String(args.objective ?? "").trim()
              if (!objective) {
                return { content: "错误：action=set/update 需要 objective。" }
              }
              await run(target, objective)
              const state = await read(target)
              return {
                content:
                  state === undefined
                    ? `已提交目标：${objective}`
                    : `已设置目标。\n${describe(state)}`,
              }
            }

            await run(target, action)
            const state = await read(target)
            return {
              content:
                state === undefined
                  ? `已执行 ${action}。`
                  : `已执行 ${action}。\n${describe(state)}`,
            }
          } catch (err) {
            return {
              content: `执行失败：${err instanceof Error ? err.message : String(err)}`,
            }
          }
        },
      })
    })
  },
})
