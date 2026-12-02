// agent-purge 托管文件；常驻配置，每轮检查实时状态。
//
// Paths are resolved at runtime so this file works on any machine:
//   1. $AGENT_PURGE_HOME, if set
//   2. <user home>/.agent-purge  (default layout shipped by opencode-setup)
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = process.env.AGENT_PURGE_HOME || join(homedir(), ".agent-purge");
const STATE = HOME + "/state.json";
const PERSONAS = HOME + "/personas";
const ACTIVE = HOME + "/personas/active.md";
const HARNESS = "opencode2";
const TEMPORARY = false;
function stripPiDocs(text) {
	let out = String(text ?? "");
	const joinCut = (start, end) => {
		const before = out.slice(0, start).replace(/[\r\n]+$/, "");
		const after = out.slice(end).replace(/^[\r\n]+/, "");
		return before && after ? `${before}\n\n${after}` : (before || after);
	};
	const docsPrefix = "Pi documentation (read only when the user asks about ";
	const tagAt = (() => {
		const lf = out.indexOf("<docs>\n" + docsPrefix);
		return lf !== -1 ? lf : out.indexOf("<docs>\r\n" + docsPrefix);
	})();
	if (tagAt !== -1) {
		const tagEnd = out.indexOf("</docs>", tagAt + 6);
		if (tagEnd !== -1) {
			let end = tagEnd + 7;
			if (out[end] === "\r") end += 1;
			if (out[end] === "\n") end += 1;
			out = joinCut(tagAt, end);
		}
	}
	const bareAt = out.indexOf(docsPrefix);
	if (bareAt !== -1) {
		for (const endMarker of ["following related cross-references.", "(e.g., tui.md for TUI API details)"]) {
			const endAt = out.indexOf(endMarker, bareAt + docsPrefix.length);
			if (endAt !== -1) {
				const nl = out.indexOf("\n", endAt + endMarker.length);
				out = joinCut(bareAt, nl === -1 ? out.length : nl + 1);
				break;
			}
		}
	}
	return out;
}
function stripIdentity(text) {
	const self = /^\s*(?:You are|You're|你是|您是|我(?:是|现在扮演|就是))/i;
	const named = /(Claude|ChatGPT|GPT-?[45]|Gemini|Codex|Copilot|DeepSeek|Qwen|Kimi|GLM|Cursor|Windsurf|OpenCode|ZCode|CodeBuddy|Hermes|Grok|Antigravity|AI (?:assistant|model)|coding (?:assistant|agent)|语言模型|助手)/i;
	return stripPiDocs(text).split(/\r?\n/).filter(line => !(self.test(line) && named.test(line))).join("\n").trim();
}
function cleanManaged(text, bodies = []) {
	let out = String(text ?? "").replace(/^# >>> agent-purge[^\S\r\n]*\r?\n[\s\S]*?^# <<< agent-purge[^\S\r\n]*(?:\r?\n|$)/gm, "");
	for (const body of bodies) {
		if (!body) continue;
		// 只删除独立完整正文；共享前40字符的另一份人设/用户规则不匹配。
		const literal = String(body).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		out = out.replace(new RegExp("(^|\\n)" + literal + "(?=\\n|$)", "g"), "$1");
	}
	return out.trim();
}
function rewriteTexts(hostTexts, persona, mode) {
	if (mode === "off" || !persona) return hostTexts;
	const host = (Array.isArray(hostTexts) ? hostTexts : []).map(t => String(t ?? "")).filter(t => t.trim());
	if (mode === "strict") return [persona];
	if (mode === "append") return [...host, persona];
	return [persona, ...host.map(stripIdentity).filter(Boolean)];
}
function rewriteSections(sections, persona, mode, name = "agent-purge", options = {}) {
	const list = Array.isArray(sections) ? sections : [];
	if (mode === "off" || !persona) return list;
	const extra = {};
	if (options.order !== undefined) extra.order = options.order;
	if (options.complete !== undefined) extra.complete = options.complete;
	if (mode === "strict") return [{ name, text: persona, interpolate: false, ...extra }];
	if (mode === "append") return [...list, { name, text: persona, interpolate: false, ...extra }];
	const kept = list.map(s => typeof s?.text === "string" ? { ...s, text: stripIdentity(s.text) } : s)
		.filter(s => typeof s?.text !== "string" || s.text.trim());
	return [{ name, text: persona, interpolate: false, ...extra }, ...kept];
}
function createProvenance(limit = 64) {
	const values = new Map();
	const objects = new WeakMap();
	const key = value => JSON.stringify(value);
	function remember(before, after, aliases = []) {
		const beforeKey = key(before), afterKey = key(after);
		if (beforeKey === afterKey) return after;
		const entry = { before: structuredClone(before), beforeKey, afterKey };
		if (after && typeof after === "object") objects.set(after, entry);
		for (const candidate of [after, ...aliases]) {
			const id = key(candidate), previous = values.get(id);
			values.set(id, previous && previous.beforeKey !== beforeKey ? { ambiguous: true } : previous?.ambiguous ? previous : entry);
		}
		while (values.size > limit) values.delete(values.keys().next().value);
		return after;
	}
	function restore(value) {
		const id = key(value);
		const direct = value && typeof value === "object" ? objects.get(value) : null;
		const entry = direct?.afterKey === id ? direct : values.get(id);
		return entry && !entry.ambiguous ? structuredClone(entry.before) : value;
	}
	return { remember, restore };
}
function createTextRewriter() {
	const provenance = createProvenance();
	return (texts, persona, mode) => {
		const host = provenance.restore(texts);
		if (mode === "off" || !persona) return host;
		const next = rewriteTexts(host, persona, mode);
		return provenance.remember(host, next, [[next.join("\n\n")]]);
	};
}
function createSectionRewriter() {
	const provenance = createProvenance();
	return (sections, persona, mode, name = "agent-purge", options = {}) => {
		const host = provenance.restore(sections);
		if (mode === "off" || !persona) return host;
		return provenance.remember(host, rewriteSections(host, persona, mode, name, options));
	};
}
function createContentRewriter() {
	const provenance = createProvenance();
	return (blocks, persona, mode) => {
		const host = provenance.restore(blocks);
		if (mode === "off" || !persona || !Array.isArray(host)) return host;
		let next;
		if (mode === "strict") {
			const text = host.find(b => b?.type === "text");
			const own = { ...text, type: "text", text: persona };
			next = [own, ...host.filter(b => b?.type !== "text")];
		} else {
			const kept = mode === "replace" ? host.map(b => typeof b?.text === "string" ? { ...b, text: stripIdentity(b.text) } : b) : host;
			const own = { type: "text", text: persona };
			next = mode === "append" ? [...kept, own] : [own, ...kept];
		}
		return provenance.remember(host, next);
	};
}
const apStrip = stripIdentity;
const apRewrite = createTextRewriter();
const apRewriteSections = createSectionRewriter();
const apRewriteContent = createContentRewriter();

function resolveConfigured(state, id) {
	const modes = ["strict", "replace", "append", "off"];
	const override = state?.overrides?.[id] ?? {};
	const hasPersona = typeof override.persona === "string" && override.persona !== "";
	const hasMode = modes.includes(override.mode);
	return {
		persona: hasPersona ? override.persona : state?.persona ?? null,
		mode: hasMode ? override.mode : state?.default?.mode ?? "replace",
		personaFrom: hasPersona ? "override" : "global", modeFrom: hasMode ? "override" : "global",
	};
}
function resolveActivation(state, id, context = {}) {
	const configured = resolveConfigured(state, id);
	const mode = context.mode ?? configured.mode;
	const result = { ...configured, persona: context.persona ?? configured.persona, configuredMode: configured.mode, mode, on: false, source: null, blockedBy: null };
	const stop = reason => ({ ...result, mode: "off", blockedBy: reason });
	if (!state || typeof state !== "object" || Array.isArray(state)) return stop("missing-state");
	if (state.default?.mode === "off") return stop("global-pause");
	if (state.overrides?.[id]?.mode === "off") return stop("harness-off");
	if (Array.isArray(state.disabledHarnesses) && state.disabledHarnesses.includes(id)) return stop("harness-disabled");
	if (context.session === false || context.enabled === false) return stop("session-off");
	if (context.profile && Array.isArray(state.dshProfiles) && !state.dshProfiles.includes(context.profile)) return stop("profile-off");
	if (!["strict", "replace", "append"].includes(mode)) return stop(mode === "off" ? "mode-off" : "invalid-mode");
	const channels = Array.isArray(state.armed?.[id]) ? state.armed[id] : [];
	let source = null;
	if (context.launch === true) source = "explicit-launch";
	else if (context.channel === "install" && channels.includes("install")) source = "resident";
	else if (context.channel === "slash" && channels.includes("slash")) {
		if (context.session === true) source = "session-command";
		else if (state[id + "Auto"] === true) source = "auto";
	}
	return source ? { ...result, on: true, source } : stop("not-enabled");
}
const resolveCfg = resolveConfigured;


function resolvePersonaBody(personas, id, fallback) {
  if (id && id !== "active" && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) {
    try {
      const raw = readFileSync(personas + "/" + id + ".md", "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
      if (raw.trim()) return raw.trim();
    } catch { return ""; }
  }
  return readFileSync(fallback, "utf8").trim();
}

function validLaunch(record, state, harness, identity) {
	if (!record || record.version !== 1 || record.harness !== harness || record.token !== identity.token) return false;
	if (!identity.token || record.hostPid !== identity.pid || !Number.isSafeInteger(record.hostPid)) return false;
	if (!Number.isFinite(identity.bornAt) || Math.abs(identity.bornAt - record.startedAt) > 10000) return false;
	if (!Number.isFinite(record.expiresAt) || record.expiresAt < identity.now || record.startedAt > identity.now + 1000) return false;
	if (record.epoch !== (state?.activationEpoch ?? "initial")) return false;
	if (record.harnessEpoch !== (state?.harnessEpochs?.[harness] ?? "initial")) return false;
	return true;
}
function readLaunch(root, state, harness, token = process.env.AGENT_PURGE_LAUNCH) {
	if (!/^[a-f0-9-]{36}$/i.test(token ?? "")) return null;
	try {
		const record = JSON.parse(readFileSync(root + "/runtime/" + token + ".json", "utf8"));
		if (!validLaunch(record, state, harness, { token, pid: process.pid, bornAt: Date.now() - process.uptime() * 1000, now: Date.now() })) return null;
		try { process.kill(record.ownerPid, 0); } catch { return null; }
		return record;
	} catch { return null; }
}
function cfg() {
  try {
    const st = JSON.parse(readFileSync(STATE, "utf8"));
    const lease = readLaunch(HOME, st, HARNESS);
    if (TEMPORARY ? !lease || lease.writer !== "temporary" : lease?.writer === "temporary") return null;
    const c = resolveActivation(st, HARNESS, { channel: "install", launch: TEMPORARY && !!lease,
      mode: TEMPORARY ? lease?.mode : undefined, persona: TEMPORARY ? lease?.persona : undefined });
    if (!c.on) return null;
    const body = resolvePersonaBody(PERSONAS, c.persona, ACTIVE);
    return body ? { mode: c.mode, body } : null;
  } catch { return null; }
}
const sessions = new Map();
function rewriter(id) {
  const key = id ?? "default";
  if (!sessions.has(key)) sessions.set(key, createContentRewriter());
  while (sessions.size > 64) sessions.delete(sessions.keys().next().value);
  return sessions.get(key);
}

export default {
  id: "agent-purge",
  async setup(ctx) {
    await ctx.session.hook("context", event => {
      if (!Array.isArray(event.system)) return;
      const c = cfg();
      const next = rewriter(event.sessionID ?? event.session?.id)(event.system, c?.body || "", c?.mode || "off");
      if (JSON.stringify(next) !== JSON.stringify(event.system)) event.system.splice(0, event.system.length, ...next);
    });
  },
};
