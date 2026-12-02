import { Context } from "@deepseek-ai/cordis"
import Credentials from "@deepseek-ai/dsh-credentials"
import LocalCredentials from "@deepseek-ai/dsh-credentials-local"
import Llm from "@deepseek-ai/dsh-llm"
import Commands from "@deepseek-ai/dsh-commands"
import * as Hub from "dsh-codearts-auth"

const home = process.env.HUB_HOME!
process.env.DSH_HOME = home

function log(...parts: unknown[]) {
  console.log("[probe]", ...parts)
}

const ctx = new Context()

ctx.on("internal/error", (error: unknown) => log("internal/error", error))
ctx.on("internal/warning", (message: unknown) => log("internal/warning", message))

try {
  ctx.plugin(LocalCredentials as never, { path: `${home}/.credentials.yaml` } as never)
  log("credentials-local mounted")
} catch (error) {
  log("credentials-local failed", error)
}

try {
  ctx.plugin(Credentials as never)
  log("credentials service mounted")
} catch (error) {
  log("credentials service failed", error)
}

try {
  ctx.plugin(Llm as never)
  log("llm mounted")
} catch (error) {
  log("llm failed", error)
}

try {
  ctx.plugin(Commands as never)
  log("commands mounted")
} catch (error) {
  log("commands failed", error)
}

await new Promise((resolve) => setTimeout(resolve, 1500))

try {
  ctx.plugin(Hub as never)
  log("hub mounted")
} catch (error) {
  log("hub failed", error)
}

await new Promise((resolve) => setTimeout(resolve, 4000))

try {
  log("providers", JSON.stringify((ctx as never as { llm: { listProviders(): unknown } }).llm.listProviders(), null, 2))
} catch (error) {
  log("listProviders failed", error)
}

log("services", Object.keys(ctx).filter((key) => !key.startsWith("_")).join(","))
process.exit(0)
