import { readFileSync } from "node:fs"

const state = JSON.parse(readFileSync("C:/Users/DR/.local/state/opencode/service.json", "utf8")) as {
  url: string
  password?: string
}

const base = state.url
const auth = state.password ?? ""

async function post(path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Basic ${Buffer.from(`opencode:${auth}`).toString("base64")}`,
    },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, text: text.slice(0, 300) }
}

console.log("basic auth:", await post("/api/rpc.call?rpcID=providers-hub&method=call", { input: { method: "provider.getOrder", payload: {} } }))
