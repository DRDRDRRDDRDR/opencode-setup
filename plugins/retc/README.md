# retc — reasoning english to chinese

OpenCode **Desktop** 的 GUI 插件：把模型的**英文思考过程（reasoning）**实时翻译成简体中文，显示在会话右侧的独立面板里。

> 这是 [heyuan29171/retc-opencode-reasoning-translator](https://github.com/heyuan29171/retc-opencode-reasoning-translator) 的 fork，
> 主要改动：默认翻译引擎从 Bing 机翻换成聚合路由的 DeepSeek V4.1 Flash、修复代理环境下机翻返回空响应、
> 以及时间线原位替换。上游版权与 MIT 许可证保持不变。

- 侧栏面板「思考译文」，灰色背景 + 黑色文字，和正文明显分开
- 边思考边翻译：服务端订阅 `session.reasoning.*` 事件，按句切块翻译后推给面板
- 面板顶部可切换翻译模型（列出所有已配置模型）
- **原位替换**：时间线里的英文思考直接换成中文译文，块尾可切「查看原文 / 显示译文」
- 打开旧会话也会补历史译文（`history` RPC 兜底）
- **完全不写会话消息**：零上下文占用，压缩/摘要也不会有残留
- 不弹额外窗口，不修改 OpenCode 本体

## 环境要求

- OpenCode **Desktop 2.2.0+**（桌面插件 API；在 2.3.0 上开发）
- Node.js 22+（只用于构建 GUI 包）

## 安装

```powershell
git clone https://github.com/DRDRDRRDDRDR/retc-opencode-reasoning-translator.git
cd retc-opencode-reasoning-translator
npm install
npm run build
```

在 `~/.config/opencode/opencode.json` 里加：

```json
{
  "plugins": ["<absolute-path-to-retc>"]
}
```

**完全退出并重新打开 OpenCode Desktop**。进入会话后，右侧面板会多一个「思考译文」标签；也可以从侧栏 `+` 菜单或命令面板 `retc: 思考译文` 打开。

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

GUI 部分（./gui-experimental，Vite 打包）
  Panel（侧栏）+ Inline（时间线原位替换）+ Style（灰色主题 CSS）
    → 订阅 RPC 事件，按 session 过滤
    → 流式渲染，自动滚动
```

原位替换的定位方式是 part id：服务端把 reasoning 拼成 `${messageID}:reasoning:${ordinal}`，
GUI 直接用 `[data-timeline-part-id*=":reasoning:"]` 找块，不依赖 thought 容器和正文节点的层级。
原文用挂在 part 上的 `data-retc-translated` 属性配合全局样式隐藏（流式重渲染不会把它冲掉），
折叠态的块等展开后再插入译文。

排错时看 `renderer.log` 里的 `[retc] inline ...` 行：`matched=0` 表示选择器失效，
`mark=true` 但 `mdDisplay=block` 表示隐藏样式被覆盖。

整个流程只读事件，不写消息、不碰会话内容。

## 开发

```powershell
npm run watch
npm run typecheck
```

- GUI 改动：本地目录的 `./gui-experimental` 重新构建后，Desktop 会重新加载 GUI
- server 改动：需要重启 OpenCode Desktop

## 排错

- 插件没加载：看 OpenCode 日志里的 `loading plugin` / `failed to load plugin`
- 面板没有译文：确认当前模型会产出 reasoning；确认 provider 有可用额度
- GUI 改完没生效：重新 `npm run build`，必要时重启 Desktop

## License

MIT
