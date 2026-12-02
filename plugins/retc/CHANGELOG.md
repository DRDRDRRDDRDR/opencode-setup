# Changelog

## 0.3.0

默认翻译引擎从 Bing 机翻改为聚合路由的 LLM，并修复代理导致的整链路失效。

### 变更

- **默认翻译模型改为 `hub-aggregate/aggregate-deepseek-v4-1-flash`**：
  走 OpenCode 的 `generate` 接口，与主对话共用 provider 配置，不需要额外 key。
  相比机翻，长句、代码术语和中文语序明显更自然（实测单块约 1.5–2.5 秒）。
- `free/bing` 保留为可选的零 token 机翻兜底，标签改为「免费机翻 · Bing（零 token，质量一般）」。
- 新增设置版本号（`SETTINGS_VERSION = 2`）：旧的默认值（`opencode/deepseek-v4.1-flash-free`、
  `free/bing`）会在升级后自动迁移到 LLM 翻译；之后手动选回 `free/bing` 不会被重置。

### 修复

- **代理环境下译文完全断掉**：OpenCode 服务进程带 `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY` 时，
  全局 `fetch` 会走 `EnvHttpProxyAgent`，Bing 的 `ttranslatev3` 返回 **HTTP 200 但响应体为空**，
  `JSON.parse` 抛错导致 `pump` 一直 `emit(error)`、历史也不落库。
  `free/bing` 改用 `node:https` 裸连接（绕开代理）并手动跟随 `cn.bing.com` → `www.bing.com` 的 301 跳转。
- LLM 翻译返回空文本时明确抛错，不再静默写入空译文。

## 0.2.0

- 时间线**原位替换**：英文思考直接换成中文译文，块尾可切「查看原文 / 显示译文」。
- 打开旧会话时用 `history` RPC 补齐历史译文。
- 面板记住已选模型，不再被 `<select>` 重置回第一项。
- 手动向上滚动时停止自动跟随。

## 0.1.0

- 首个版本：侧栏「思考译文」面板，订阅 `session.reasoning.*` 事件，按句切块翻译。
