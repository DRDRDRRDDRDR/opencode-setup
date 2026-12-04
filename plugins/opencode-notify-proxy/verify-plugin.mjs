import plugin from "./dist/index.js";
console.log("export keys:", Object.keys(plugin));
console.log("typeof setup:", typeof plugin.setup);
const fakeCtx = {
  options: { proxy: "http://127.0.0.1:3067" },
  storage: {},
  rpc: { register: async () => {} },
};
const before = globalThis.fetch;
const dispose = await plugin.setup(fakeCtx);
const after = globalThis.fetch;
console.log("fetch wrapped:", before !== after);
const t0 = Date.now();
try {
  const r = await globalThis.fetch("https://opencode-notify-relay.anomalyco.workers.dev/", { signal: AbortSignal.timeout(15000) });
  console.log("relay via plugin ->", r.status, Date.now()-t0+"ms");
} catch (e) { console.log("relay ERR", String(e?.message||e).slice(0,80), Date.now()-t0+"ms"); }
const t1 = Date.now();
try {
  const r = await globalThis.fetch("https://example.com/", { signal: AbortSignal.timeout(15000) });
  console.log("example direct ->", r.status, Date.now()-t1+"ms");
} catch (e) { console.log("example ERR", String(e?.message||e).slice(0,80)); }
if (typeof dispose === "function") dispose();
console.log("restored:", globalThis.fetch === before);
