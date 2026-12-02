import { spawn } from "node:child_process"
import path from "node:path"
import { Plugin } from "@opencode/plugin"

/**
 * opencode-self-restart
 *
 * Adds a `restart` tool. Calling it:
 *   1. stores a resume marker (session + message + location),
 *   2. schedules a restart of the OpenCode background service,
 *   3. lets the old server exit.
 *
 * The new server loads this plugin again, finds the marker, and sends the
 * continuation message to the original session, so the agent picks up where
 * it was interrupted instead of the user having to type "continue".
 *
 * `opencode reload` already re-imports config and plugin code; this tool is
 * the fallback for a real process restart (native modules, wedged state).
 */

const KEY = "pending-restart"
const DEFAULT_MESSAGE = "重启完成，请接着刚才中断的地方继续。"
const DELAY_SECONDS = 4

type Pending = {
  sessionID: string
  directory: string
  message: string
  at: number
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function detach(command: string, args: string[]) {
  // Bun on Windows never runs a child spawned with `detached: true`, and an
  // ordinary child is enough: the helper issues Stop-Process before the old
  // server dies, and the desktop supervisor starts a fresh service.
  const child = spawn(command, args, {
    stdio: ["ignore", "ignore", "ignore"],
    windowsHide: true,
  })
  child.unref()
}

/**
 * Prefer `opencode` on PATH. When the plugin runs inside a compiled
 * `opencode`/`opencode-cli` binary, fall back to that executable so a
 * stripped PATH cannot break the restart.
 */
function cliCommand() {
  const exec = path.basename(process.execPath).toLowerCase()
  if (exec.startsWith("opencode")) return process.execPath
  return "opencode"
}

/**
 * Runs after the tool result has had time to be persisted.
 *
 * On Windows the desktop app owns the background service (`opencode-cli.exe
 * serve --service`) and `opencode service restart` does not touch it: the CLI
 * starts a second process, finds the port taken, and exits. Killing the
 * supervised process is what actually works — the desktop notices it is
 * missing and starts a fresh one in well under a second. If nothing respawns
 * (CLI-managed service), `service start` is the fallback.
 */
function scheduleRestart() {
  const command = cliCommand()
  if (process.platform === "win32") {
    const quoted = command.includes(" ") ? `& '${command}'` : command
    const script = [
      `Start-Sleep -Seconds ${DELAY_SECONDS}`,
      "$svc = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(opencode|bun)' -and $_.CommandLine -like '*serve --service*' })",
      "foreach ($p in $svc) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }",
      "Start-Sleep -Seconds 3",
      "$now = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(opencode|bun)' -and $_.CommandLine -like '*serve --service*' })",
      `if ($now.Count -eq 0) { ${quoted} service start *> $null }`,
    ].join("; ")
    detach("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script])
    return
  }
  detach("sh", [
    "-c",
    `sleep ${DELAY_SECONDS}; pkill -f 'serve --service' >/dev/null 2>&1; sleep 3; "${command}" service status >/dev/null 2>&1 || "${command}" service start >/dev/null 2>&1`,
  ])
}

export default Plugin.define({
  id: "self-restart",
  async setup(ctx) {
    // Resume the session that asked for the restart. The marker records the
    // location, so only the plugin instance for that location sends it.
    try {
      const pending = (await ctx.storage.get(KEY)) as unknown as Pending | undefined
      if (
        pending &&
        typeof pending.sessionID === "string" &&
        typeof pending.message === "string" &&
        pending.directory === ctx.location.directory
      ) {
        await ctx.storage.remove(KEY)
        void (async () => {
          for (let attempt = 0; attempt < 30; attempt++) {
            await sleep(1500)
            try {
              await ctx.session.prompt({ sessionID: pending.sessionID, text: pending.message })
              return
            } catch {
              // server or session not ready yet; retry
            }
          }
        })()
      }
    } catch {
      // a broken marker must never stop the plugin from loading
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "restart",
        description: [
          "Restart the OpenCode background service and resume this session automatically.",
          "Use it when a change needs a fresh process and `opencode reload` is not enough.",
          "The current turn is interrupted; the message you pass is sent to this session after the restart.",
        ].join(" "),
        input: {
          type: "object",
          properties: {
            message: {
              type: "string",
              description: "Continuation message sent to this session after the restart.",
            },
          },
          additionalProperties: false,
        } as never,
        execute: async (input: unknown, context: { sessionID: string }) => {
          const raw = (input ?? {}) as { message?: unknown }
          const message = typeof raw.message === "string" && raw.message.trim() ? raw.message.trim() : DEFAULT_MESSAGE
          await ctx.storage.set(KEY, {
            sessionID: context.sessionID,
            directory: ctx.location.directory,
            message,
            at: Date.now(),
          } satisfies Pending)
          scheduleRestart()
          return {
            content: `Restarting the OpenCode background service. This session will continue automatically in about ${DELAY_SECONDS + 3} seconds.`,
          }
        },
      })
    })
  },
})
