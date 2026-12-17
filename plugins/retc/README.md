# retc — reasoning english to chinese

OpenCode **Desktop** 的 GUI 插件：把模型的**英文思考过程（reasoning）**实时翻译成简体中文，显示在会话右侧的独立面板里。

> 这是 [heyuan29171/retc-opencode-reasoning-translator](https://github.com/heyuan29171/retc-opencode-reasoning-translator) 的 fork，
> 主要改动：默认翻译引擎从 Bing 机翻换成聚合路由的 DeepSeek V4.1 Flash、修复代理环境下机翻返回空响应、
> 以及 Rune Psychoscript GUI 适配。上游版权与 MIT 许可证保持不变。

- 侧栏面板「思考译文」，支持浅灰、深灰、自定义配色和字号、行高
- 边思考边翻译：服务端订阅 `session.reasoning.*` 事件，按句切块翻译后推给面板
- 面板顶部可切换翻译模型（列出所有已配置模型）
- **消息译文**：在匹配的消息底部显示译文，可折叠，原生思考块保持原样
- 打开旧会话也会补历史译文（`history` RPC 兜底）
- **完全不写会话消息**：零上下文占用，压缩/摘要也不会有残留
- 不弹额外窗口，不修改 OpenCode 本体

## 环境要求

- OpenCode **Desktop 2.6.1**，Rune GUI 合约 `1.21`
- Node.js 22.13+ 用于开发测试。GUI 直接加载 CommonJS，无需 Vite 打包。

## 安装

```powershell
git clone https://github.com/DRDRDRRDDRDR/retc-opencode-reasoning-translator.git
cd retc-opencode-reasoning-translator
npm ci --ignore-scripts
npm run typecheck
npm test
```

在 `~/.config/opencode/opencode.json` 里加：

```json
{
  "plugins": ["<absolute-path-to-retc>"]
}
```

在 Desktop 插件页启用 RETC。GUI 只申请 `server-write`，这是 `Server.RpcAsync` 的必需权限，包括查询类调用。进入会话后，从侧栏 `+` 菜单或命令面板 `retc: 思考译文` 打开。

## 使用

- 默认翻译模型：`hub-aggregate/aggregate-deepseek-v4-1-flash`（聚合路由上的 DeepSeek V4.1 Flash）
  - 走 OpenCode 的 `generate` 接口，和主对话同一套 provider 配置，不需要额外填 key
  - 比机翻在长句、代码术语、中文语序上明显更自然，实测单块约 1.5–2.5 秒
- 面板顶部下拉框可以切换翻译模型（列表来自 `ctx.model.list()`），选择会保存在插件自己的 storage 里
- `free/bing` 是零 token 机翻兜底：完全离线额度、不花任何模型费用，但译文中长句偏生硬，适合只想大概看懂时用
- 老的默认值（`opencode/deepseek-v4.1-flash-free`、`free/bing`）会在插件升级到设置版本 2 时自动迁移到 LLM 翻译；之后手动选回 `free/bing` 不会被重置
- zhipuai 系列仍然走直连请求，读取 `auth.json` 里的 zhipuai key 或环境变量 `ZHIPUAI_API_KEY`

### Bing 机翻与代理

OpenCode 服务进程通常带着 `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY` 运行。Node 的全局 `fetch`
因此会走 `EnvHttpProxyAgent`，而 Bing 的 `ttranslatev3` 经该代理会返回 **HTTP 200 但响应体为空**，
`JSON.parse` 抛错后整条机翻链路直接失败（面板一直报错、历史不落库）。

`free/bing` 因此改用 `node:https` 建立裸连接（绕开代理）并手动跟随 `cn.bing.com` → `www.bing.com`
的 301 跳转。这样即使服务进程带代理变量也能正常机翻，同时不会把思考原文送去代理。
如果你确实需要代理才能访问 Bing，把 `HTTPS_PROXY` 从服务环境里去掉再切到 `free/bing`。

## 模型与请求参数

GLM-5.3 系列（`glm-5.3-flash`、`glm-5.3-flashx`）**强制思考，不能关闭**：

- 传 `thinking: { type: "disabled" }` 会返回 400、`code 1210`（该模型强制思考，不支持关闭思考，请使用 low/high/max）
- 因此请求里**不传 `thinking`**，改用 `reasoning_effort: "low"` 把思考压到最低档；翻译是短任务，不需要 `high` / `max`
- 同时按官方推荐传 `temperature: 1`、`top_p: 0.95`

流式响应会先吐 `delta.reasoning_content`（思考帧）再吐 `delta.content`（译文帧），插件只取 `delta.content`；如果整段只有思考、没有译文，按失败处理（面板显示错误，不会一直转圈）。

错误处理：

| 情况 | 行为 |
|---|---|
| HTTP 429 / `code 1305`（并发已满） | 等 800ms 重试一次 |
| `code 1113`（无可用资源包） | 不重试，直接报「资源包不足」并交给回落链 |
| 只有 `reasoning_content`、无 `content` | 抛错，面板显示 error |

## 工作原理

```
server 部分（@opencode/plugin）
  session.reasoning.started / delta / ended
    → 按句切块（≥120 字符）
    → 默认：ctx.experimental.generate.text()（聚合 LLM）
      可选：free/bing 机翻（node:https 直连）或 zhipuai 直连
    → RPC 事件 reasoning 推给 GUI

GUI 部分（./gui-experimental → gui/plugin.toml → init.js）
  AddPanel + AddSlot("session.message.footer")
    → 订阅 rpc.retc.reasoning，按 serverId 和 sessionID 过滤
    → 切换会话或重连时重新读取 snapshot 和 history
    → stickBottom 跟随译文，手动上滚时暂停
```

Rune 不暴露 DOM，也没有思考块替换接口。消息底部只显示 `messageId` 精确匹配
`${assistantMessageID}:reasoning:${ordinal}` 前缀的译文，按 ordinal 排序。
多步回合若仅提供一个锚点，其他消息的译文请从侧栏历史查看。历史最多保留 50 块，列表排除当前块。
原生 Markdown 使用宿主配色。自定义前景、背景和字体用于纯文本，字体限默认和等宽。旧 CSS 样式不会自动迁移。

整个流程只读事件，不写消息、不碰会话内容。

## 开发

```powershell
npm run watch
npm run typecheck
npm test
```

- GUI 改动：在插件页点 Reload，或用 `--plugin-hot` 启动开发环境。`npm run build` 仅做类型检查。
- server 改动：需要重启 OpenCode Desktop

## 排错

- 插件没加载：看 OpenCode 日志里的 `loading plugin` / `failed to load plugin`
- 面板没有译文：确认当前模型会产出 reasoning；确认 provider 有可用额度
- GUI 改完没生效：确认 `./gui-experimental` 指向 `gui/plugin.toml`，并检查插件页是否需要重新启用

## License

MIT
