import { Context } from "@deepseek-ai/cordis"
import Credentials from "@deepseek-ai/dsh-credentials"
import LocalCredentials from "@deepseek-ai/dsh-credentials-local"
import Llm from "@deepseek-ai/dsh-llm"
import Commands from "@deepseek-ai/dsh-commands"
import * as Hub from "dsh-codearts-auth"
import { readFileSync } from "node:fs"

const home = process.env.HUB_HOME!
process.env.DSH_HOME = home
const out = (...parts: unknown[]) => console.log("[sweep]", ...parts)

const ctx = new Context()
ctx.plugin(LocalCredentials as never, { path: `${home}/.credentials.yaml` } as never)
ctx.plugin(Credentials as never)
ctx.plugin(Llm as never)
ctx.plugin(Commands as never)
await new Promise((resolve) => setTimeout(resolve, 1000))
ctx.plugin(Hub as never)
await new Promise((resolve) => setTimeout(resolve, 6000))

const key = readFileSync(`${home}/openai-gateway/api-key`, "utf8").trim()
const auth = { authorization: `Bearer ${key}`, "content-type": "application/json" }
const list = (await (await fetch("http://127.0.0.1:8326/v1/models", { headers: auth })).json()) as {
  data: { id: string; owned_by: string }[]
}

const firstByOwner = new Map<string, string>()
for (const model of list.data) if (!firstByOwner.has(model.owned_by)) firstByOwner.set(model.owned_by, model.id)

const only = process.env.HUB_ONLY?.split(",").filter(Boolean)
const entries = [...firstByOwner.entries()].filter(([owner]) => !only || only.includes(owner))
out("providers", entries.length)

async function test(owner: string, model: string) {
  const started = Date.now()
  try {
    const response = await fetch("http://127.0.0.1:8326/v1/chat/completions", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], max_tokens: 16, stream: false }),
      signal: AbortSignal.timeout(60000),
    })
    const text = await response.text()
    const status = response.ok ? "OK" : "FAIL"
    const detail = response.ok ? "" : text.replace(/\s+/g, " ").slice(0, 180)
    out(status, owner, model, `${Date.now() - started}ms`, detail)
  } catch (error) {
    out("ERR", owner, model, String(error).slice(0, 160))
  }
}

for (let index = 0; index < entries.length; index += 3) {
  await Promise.all(entries.slice(index, index + 3).map(([owner, model]) => test(owner, model)))
}

process.exit(0)
