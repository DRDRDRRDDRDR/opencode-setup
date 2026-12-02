import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

/**
 * Where the hosted hub reads and writes its state.
 *
 * This is a regression test, not decoration: setting
 * `DSH_JET_HUB_STATE_DIR` to `<home>/jet-hub` looked right but made the hub
 * append another `jet-hub`, so it booted on an empty directory — 0 accounts,
 * 0 history, no gateway key — while the real data sat next to it.
 *
 * The resolver's real order is:
 *   DSH_JET_HUB_STATE_DIR > profileContext.home > DSH_HOME > ~/.dsh
 * and the hub then appends `jet-hub/` to whatever it returns. So the variable
 * must be the *base* home, never the hub subdirectory.
 */

const HOME_DIR = path.join(homedir(), ".config", "opencode", "providers-hub")

// Keep the real environment; only assert on what the plugin sets.
const saved = { ...process.env }
const restore = () => {
  for (const key of ["DSH_JET_HUB_STATE_DIR", "DSH_HOME"]) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
}

let failed = 0
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`)
  if (!ok) failed++
}

const store = await import(
  pathToFileURL(
    path.join(import.meta.dir, "..", "node_modules", "dsh-providers-hub", "lib", "jet-hub-store.js"),
  ).href
)
const { resolveJetHubHome } = store as { resolveJetHubHome: (ctx: unknown) => string }

const ctxWithProfile = { reflect: { get: (name: string) => (name === "profileContext" ? { home: path.join(homedir(), ".dsh") } : undefined) } }
const ctxPlain = { reflect: { get: () => undefined } }

// What the plugin sets today.
process.env.DSH_JET_HUB_STATE_DIR = HOME_DIR
process.env.DSH_HOME = HOME_DIR

check("base home is the OpenCode directory", resolveJetHubHome(ctxPlain) === HOME_DIR, resolveJetHubHome(ctxPlain))
check(
  "a profileContext cannot pull it back to ~/.dsh",
  resolveJetHubHome(ctxWithProfile) === HOME_DIR,
  resolveJetHubHome(ctxWithProfile),
)

// The hub appends `jet-hub` to the base. That appended path is the one that
// actually holds the accounts and ledger, so assert on it, not on the base.
const stateDir = resolveJetHubHome(ctxWithProfile)
const stateFile = path.join(stateDir, "jet-hub", "state.json")
const ledgerFile = path.join(stateDir, "jet-hub", "token-ledger.json")
const gatewayKey = path.join(stateDir, "openai-gateway", "api-key")

check("state.json is where the accounts live", existsSync(stateFile), stateFile)
check("token-ledger.json is present", existsSync(ledgerFile), ledgerFile)
check("gateway key is present", existsSync(gatewayKey), gatewayKey)

if (existsSync(stateFile)) {
  const state = JSON.parse(readFileSync(stateFile, "utf8")) as { accounts?: unknown[]; gatewayAllowLan?: unknown }
  const accounts = Array.isArray(state.accounts) ? state.accounts.length : 0
  check("the store is not an empty stub", accounts > 1, `${accounts} accounts`)
  check("gateway is pinned to loopback", state.gatewayAllowLan === false, String(state.gatewayAllowLan))
}

// The broken shape: base = <home>/jet-hub makes the hub read <home>/jet-hub/jet-hub.
process.env.DSH_JET_HUB_STATE_DIR = path.join(HOME_DIR, "jet-hub")
const doubled = path.join(resolveJetHubHome(ctxPlain), "jet-hub", "state.json")
check(
  "the doubled path is NOT what we point at",
  doubled !== stateFile,
  `would have been ${doubled}`,
)

restore()
console.log(failed === 0 ? "\nPASS" : `\nFAIL (${failed})`)
process.exit(failed === 0 ? 0 : 1)
