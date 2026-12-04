import plugin from "./dist/index.js";
const ctx = { options: { proxy: "http://127.0.0.1:3067" }, storage: {}, rpc: { register: async () => {} } };
const dispose = await plugin.setup(ctx);
// 模拟通知插件真实的 POST（加密 box 形状），确认整条出网链路而不是 GET 首页
const t0 = Date.now();
try {
  const r = await fetch("https://opencode-notify-relay.anomalyco.workers.dev/v2/notify/AAAA", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ box: "AAAA" }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await r.text();
  console.log("POST /v2/notify ->", r.status, Date.now()-t0+"ms", "|", body.slice(0, 60));
} catch (e) { console.log("POST ERR", String(e?.message||e).slice(0,90), Date.now()-t0+"ms"); }
if (typeof dispose === "function") dispose();
