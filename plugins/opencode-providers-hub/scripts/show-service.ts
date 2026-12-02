import { readFileSync } from "node:fs"

const state = JSON.parse(readFileSync("C:/Users/DR/.local/state/opencode/service.json", "utf8")) as {
  url?: string
  password?: string
  token?: string
  headers?: Record<string, string>
}
console.log(Object.keys(state))
console.log(JSON.stringify({ ...state, password: state.password ? "***" : undefined }, null, 2).slice(0, 800))
